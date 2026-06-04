import {Editor, Modal, Notice, Plugin, TAbstractFile, TFile, debounce} from "obsidian";
import {PeppermintClient} from "./api/client";
import {AuthError, RateLimitError} from "./api/errors";
import {Puller, PullResult} from "./sync/pull";
import {Pusher, PushResult} from "./sync/push";
import {StateStore, emptyState} from "./sync/state";
import {DEFAULT_SETTINGS, PeppermintSettingTab, PluginSettings} from "./settings";
import {SelfTwinSuggest} from "./twin/autocomplete";
import {classifyReply, formatCallout, formatDeclineCallout, insertCalloutBelow} from "./twin/renderer";
import {NudgeService} from "./ui/nudge";
import {PeppermintStatusBar} from "./ui/status-bar";
import {PhaseStatus, SyncPhase, SyncStatus, emptyStatus} from "./ui/sync-status";

const EVENT_DEBOUNCE_MS = 3000;
const SETTINGS_TAB_ID = "peppermint";

export default class PeppermintPlugin extends Plugin {
	settings!: PluginSettings;
	fetchedDisplayName: string | null = null;
	private client!: PeppermintClient;
	private state!: StateStore;
	private puller!: Puller;
	private pusher!: Pusher;
	private statusBar!: PeppermintStatusBar;
	private nudge!: NudgeService;
	private syncStatus: SyncStatus = emptyStatus();
	private pullIntervalId: number | null = null;
	private pushIntervalId: number | null = null;
	private pullInFlight = false;
	private pushInFlight = false;
	private scheduleEventPull!: () => void;
	private authModalOpen = false;

	async onload() {
		await this.loadSettings();

		this.client = new PeppermintClient({
			baseUrl: this.settings.apiUrl,
			apiKey: this.settings.apiKey,
			clientVersion: this.manifest.version,
		});
		this.state = new StateStore(this);

		const reporter = (phase: SyncPhase, update: Partial<PhaseStatus>) => this.report(phase, update);
		this.puller = new Puller(this.app.vault, this.client, this.state, () => this.settings, reporter);
		this.pusher = new Pusher(this.app.vault, this.client, this.state, () => this.settings, reporter);

		this.statusBar = new PeppermintStatusBar(this, () => this.openSettingsTab());
		this.statusBar.render(this.syncStatus);

		this.nudge = new NudgeService({
			getSettings: () => this.settings,
			saveSettings: () => this.saveData(this.settings),
		});

		this.addSettingTab(new PeppermintSettingTab(this.app, this));

		this.registerEditorSuggest(new SelfTwinSuggest(this.app, {
			getDisplayName: () => this.getEffectiveDisplayName(),
			isEnabled: () => this.settings.enableTwin && (this.isLocal || !!this.settings.apiKey),
			onSelect: (ctx) => this.handleTwinSelect(ctx.editor, ctx.triggerStart, ctx.context, ctx.displayName),
		}));

		this.addCommand({
			id: "peppermint-sync-now",
			name: "Sync vault to Peppermint now",
			callback: () => this.triggerPull({force: false}),
		});

		this.addCommand({
			id: "peppermint-bulk-reimport",
			name: "Bulk re-import vault",
			callback: () => this.bulkReimport(),
		});

		this.addCommand({
			id: "peppermint-pull-now",
			name: "Pull from Peppermint now",
			callback: () => this.triggerPush(),
		});

		this.scheduleEventPull = debounce(
			() => this.triggerPull({force: false}),
			EVENT_DEBOUNCE_MS,
			true,
		);

		this.registerEvent(this.app.vault.on("modify", (f) => this.onVaultEvent(f)));
		this.registerEvent(this.app.vault.on("create", (f) => this.onVaultEvent(f)));

		this.restartPullInterval();
		this.restartPushInterval();

		if (!this.settings.installedAt) {
			this.settings.installedAt = new Date().toISOString();
			await this.saveSettings();
		}

		// Fire-and-forget profile fetch on load so the @-self autocomplete
		// knows the user's name even before they open the settings tab.
		if (this.settings.apiKey || this.isLocal) void this.testConnection();

		// Evaluate the nudge on load and once a day thereafter.
		this.nudge.check();
		this.registerInterval(window.setInterval(() => this.nudge.check(), 24 * 60 * 60 * 1000));
	}

	getEffectiveDisplayName(): string {
		const set = this.settings.displayName.trim();
		if (set) return set;
		return this.fetchedDisplayName ?? "Me";
	}

	onunload() {
		this.clearPullInterval();
		this.clearPushInterval();
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<PluginSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.client.updateConfig({
			baseUrl: this.settings.apiUrl,
			apiKey: this.settings.apiKey,
			clientVersion: this.manifest.version,
		});
		this.restartPullInterval();
		this.restartPushInterval();
	}

	async testConnection(): Promise<void> {
		// /user/me verifies auth and gives us the display name in one call.
		// Auto-populate settings.displayName on first successful fetch so the
		// autocomplete has something to offer before the user customizes it.
		const me = await this.client.getMe();
		this.fetchedDisplayName = me.display_name?.trim() || me.username?.trim() || null;
		if (!this.settings.displayName.trim() && this.fetchedDisplayName) {
			this.settings.displayName = this.fetchedDisplayName;
			await this.saveData(this.settings);
		}
		// Register the plugin as a connected integration so the backend can
		// surface a connected state and emit `integration_connected` to PostHog.
		// Best-effort: never block test-connection on this.
		try {
			await this.client.connectApiKey();
		} catch {
			// Older backends without the endpoint will 404; ignore.
		}
	}

	async bulkReimport(): Promise<PullResult> {
		return this.triggerPull({force: true});
	}

	async clearSyncState(): Promise<void> {
		await this.state.save(emptyState());
	}

	private report(phase: SyncPhase, update: Partial<PhaseStatus>): void {
		const current = this.syncStatus[phase];
		this.syncStatus = {
			...this.syncStatus,
			[phase]: {
				state: update.state ?? current.state,
				lastAt: update.lastAt ?? current.lastAt,
				message: update.message === undefined ? current.message : update.message,
			},
		};
		this.statusBar.render(this.syncStatus);
	}

	private onVaultEvent(file: TAbstractFile) {
		if (!(file instanceof TFile)) return;
		if (file.extension !== "md") return;
		if (!this.settings.enablePull) return;

		// Record writes to user-authored files (not our own Peppermint/ writes)
		// as the nudge's signal for "is the user actually using this vault?".
		const pushTarget = (this.settings.pushTargetFolder || "Peppermint").replace(/\/+$/, "");
		const isPluginWrite = file.path === pushTarget || file.path.startsWith(pushTarget + "/");
		if (!isPluginWrite) {
			void this.nudge.recordUserWrite();
		}

		this.scheduleEventPull();
	}

	private get isLocal(): boolean {
		return this.settings.apiUrl.includes("localhost") || this.settings.apiUrl.includes("127.0.0.1");
	}

	private async triggerPull(opts: {force: boolean}): Promise<PullResult> {
		const empty: PullResult = {scanned: 0, submitted: 0, imported: 0, skipped: 0, errors: []};
		if (this.pullInFlight) return empty;
		if (!this.settings.enablePull) return empty;
		if (!this.isLocal && !this.settings.apiKey) {
			new Notice("Peppermint: set your API key in settings to enable sync");
			return empty;
		}
		this.pullInFlight = true;
		try {
			if (this.settings.dryRun) {
				new Notice("Peppermint: dry-run — skipping upload");
				return empty;
			}
			const result = await this.puller.run({force: opts.force});
			if (result.submitted > 0) {
				new Notice(`Peppermint: imported ${result.imported} note${result.imported === 1 ? "" : "s"}`);
			}
			return result;
		} catch (err) {
			this.handleSyncError(err);
			return {...empty, errors: [(err as Error).message]};
		} finally {
			this.pullInFlight = false;
		}
	}

	private async triggerPush(): Promise<PushResult> {
		const empty: PushResult = {fetched: 0, written: 0, appended: 0, skipped: 0, errors: []};
		if (this.pushInFlight) return empty;
		if (!this.settings.enablePush) return empty;
		if (!this.isLocal && !this.settings.apiKey) {
			new Notice("Peppermint: set your API key in settings to enable sync");
			return empty;
		}
		this.pushInFlight = true;
		try {
			if (this.settings.dryRun) {
				new Notice("Peppermint: dry-run — skipping vault writes");
				return empty;
			}
			const result = await this.pusher.run();
			if (result.written > 0 || result.appended > 0) {
				const parts = [
					result.written > 0 ? `wrote ${result.written}` : null,
					result.appended > 0 ? `appended ${result.appended}` : null,
				].filter(Boolean);
				new Notice(`Peppermint: ${parts.join(", ")} from Peppermint`);
			}
			return result;
		} catch (err) {
			this.handleSyncError(err);
			return {...empty, errors: [(err as Error).message]};
		} finally {
			this.pushInFlight = false;
		}
	}

	private async handleTwinSelect(
		editor: Editor,
		triggerStart: {line: number; ch: number},
		context: string,
		_displayName: string,
	): Promise<void> {
		if (!this.isLocal && !this.settings.apiKey) {
			new Notice("Peppermint: set your API key to use the twin");
			return;
		}
		if (!context.trim()) {
			new Notice("Peppermint: type some context first, then @<name>");
			return;
		}

		this.report("twin", {state: "syncing"});
		try {
			const raw = await this.client.askTwin(context);
			const reply = {
				response: raw.response,
				sourceCount: raw.source_count,
				confidence: raw.confidence ?? null,
				latestMemoryAt: raw.latest_memory_at ?? null,
			};
			const callout = classifyReply(reply) === "ok"
				? formatCallout(reply)
				: formatDeclineCallout("empty");
			insertCalloutBelow(editor, triggerStart, callout);
			this.report("twin", {state: "ok", lastAt: new Date(), message: null});
		} catch (err) {
			if (err instanceof AuthError) {
				this.report("twin", {state: "error", message: "API key invalid"});
				this.surfaceAuthError();
			} else if (err instanceof RateLimitError) {
				this.report("twin", {state: "rate-limited", message: `retry in ${err.retryAfterSeconds}s`});
				new Notice(`Peppermint: twin rate-limited — retry in ${err.retryAfterSeconds}s`);
			} else {
				this.report("twin", {state: "error", message: (err as Error).message});
				new Notice(`Peppermint: twin request failed — ${(err as Error).message}`);
			}
		}
	}

	private handleSyncError(err: unknown): void {
		console.error("Peppermint sync failed", err);
		if (err instanceof AuthError) {
			this.surfaceAuthError();
		}
	}

	private surfaceAuthError(): void {
		if (this.authModalOpen) return;
		this.authModalOpen = true;
		new AuthErrorModal(this.app, () => {
			this.authModalOpen = false;
			this.openSettingsTab();
		}).open();
	}

	private openSettingsTab(): void {
		const setting = (this.app as unknown as {setting: {open: () => void; openTabById: (id: string) => void}}).setting;
		if (setting) {
			setting.open();
			setting.openTabById(SETTINGS_TAB_ID);
		}
	}

	private restartPullInterval() {
		this.clearPullInterval();
		if (!this.settings.enablePull) return;
		const ms = Math.max(60_000, this.settings.pullIntervalMinutes * 60_000);
		this.pullIntervalId = window.setInterval(() => this.triggerPull({force: false}), ms);
		this.registerInterval(this.pullIntervalId);
	}

	private clearPullInterval() {
		if (this.pullIntervalId !== null) {
			window.clearInterval(this.pullIntervalId);
			this.pullIntervalId = null;
		}
	}

	private restartPushInterval() {
		this.clearPushInterval();
		if (!this.settings.enablePush) return;
		const ms = Math.max(60_000, this.settings.pushIntervalMinutes * 60_000);
		this.pushIntervalId = window.setInterval(() => this.triggerPush(), ms);
		this.registerInterval(this.pushIntervalId);
	}

	private clearPushInterval() {
		if (this.pushIntervalId !== null) {
			window.clearInterval(this.pushIntervalId);
			this.pushIntervalId = null;
		}
	}
}

class AuthErrorModal extends Modal {
	constructor(app: typeof Plugin.prototype.app, private onAcknowledge: () => void) {
		super(app);
	}

	onOpen() {
		this.contentEl.createEl("h3", {text: "Peppermint: API key invalid"});
		this.contentEl.createEl("p", {
			text: "Your Peppermint API key is missing, expired, or has been revoked. Open settings to paste a fresh key.",
		});
		const btns = this.contentEl.createDiv({cls: "modal-button-container"});
		const open = btns.createEl("button", {text: "Open settings", cls: "mod-cta"});
		open.onclick = () => {
			this.close();
			this.onAcknowledge();
		};
		const dismiss = btns.createEl("button", {text: "Dismiss"});
		dismiss.onclick = () => this.close();
	}

	onClose() {
		this.contentEl.empty();
	}
}
