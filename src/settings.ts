import {App, Modal, Notice, PluginSettingTab, Setting, debounce} from "obsidian";
import type PeppermintPlugin from "./main";

export interface PluginSettings {
	apiUrl: string;
	apiKey: string;
	vaultName: string;
	sourceFolders: string[];
	pushTargetFolder: string;
	pullIntervalMinutes: number;
	pushIntervalMinutes: number;
	enablePull: boolean;
	enablePush: boolean;
	enableTwin: boolean;
	displayName: string;
	dryRun: boolean;
	installedAt: string | null;
	nudgeShownAt: string | null;
	lastUserWriteAt: string | null;
}

// Curation policy for what lands in the vault. Not user-tunable on purpose —
// the vault is for synthesized knowledge (profile-tier facts) and standout
// captures (episodes that the backend scored >= 0.5). Tuning happens here,
// not in settings, so the defaults stay coherent across users.
export const CURATION_POLICY = {
	minImportance: 0.5,
	tiers: ["profile", "episode"],
} as const;

export const DEFAULT_SETTINGS: PluginSettings = {
	apiUrl: "https://api.peppermint.com",
	apiKey: "",
	vaultName: "",
	sourceFolders: [],
	pushTargetFolder: "Peppermint",
	pullIntervalMinutes: 5,
	pushIntervalMinutes: 5,
	enablePull: true,
	enablePush: true,
	enableTwin: true,
	// Empty by default — we auto-populate from /user/me once the API key
	// verifies. User can still override in settings; a user-typed value wins
	// over the auto-fetched one.
	displayName: "",
	dryRun: false,
	installedAt: null,
	nudgeShownAt: null,
	lastUserWriteAt: null,
};


export class PeppermintSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: PeppermintPlugin) {
		super(app, plugin);
	}

	display(): void {
		const {containerEl} = this;
		containerEl.empty();

		containerEl.createEl("h2", {text: "Connection"});

		new Setting(containerEl)
			.setName("Peppermint API URL")
			.setDesc("Defaults to production. Only change if you're pointing at staging (dev-api.peppermint.com) or another environment.")
			.addText(text => text
				.setPlaceholder("https://api.peppermint.com")
				.setValue(this.plugin.settings.apiUrl)
				.onChange(async (value) => {
					this.plugin.settings.apiUrl = value.trim() || "https://api.peppermint.com";
					await this.plugin.saveSettings();
				}));

		containerEl.createEl("p", {
			text: "Using Peppermint local mode? Paste the local server URL from the Peppermint app\u2019s Integrations settings and leave API Key empty.",
			cls: "setting-item-description",
		});

		const keyStatusEl = containerEl.createDiv({cls: "peppermint-key-status"});
		// Ref for the display-name input so we can refresh its placeholder
		// after /user/me comes back (testConnection populates fetchedDisplayName).
		let displayNameInput: HTMLInputElement | null = null;

		const verify = debounce(async () => {
			const key = this.plugin.settings.apiKey;
			if (!key) {
				keyStatusEl.removeClass("peppermint-key-status--ok", "peppermint-key-status--error");
				keyStatusEl.setText("");
				return;
			}
			keyStatusEl.removeClass("peppermint-key-status--ok", "peppermint-key-status--error");
			keyStatusEl.setText("Verifying…");
			try {
				await this.plugin.testConnection();
				keyStatusEl.setText("✓ Connected");
				keyStatusEl.addClass("peppermint-key-status--ok");
				if (displayNameInput && this.plugin.fetchedDisplayName) {
					displayNameInput.placeholder = this.plugin.fetchedDisplayName;
					if (!displayNameInput.value) {
						displayNameInput.value = this.plugin.settings.displayName;
					}
				}
			} catch (err) {
				keyStatusEl.setText(`✗ ${(err as Error).message}`);
				keyStatusEl.addClass("peppermint-key-status--error");
			}
		}, 600, true);

		new Setting(containerEl)
			.setName("API key")
			.setDesc("Your Peppermint API key (starts with pep_). Verified automatically.")
			.addText(text => {
				text.inputEl.type = "password";
				text.setPlaceholder("pep_...")
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value.trim();
						await this.plugin.saveSettings();
						verify();
					});
			});

		// Intentionally no auto-verify on tab open — verification only fires
		// when the key actually changes. Returning users rely on the status
		// bar for ongoing health signal.

		containerEl.createEl("h2", {text: "Sync — vault → Peppermint"});

		new Setting(containerEl)
			.setName("Enable pull")
			.setDesc("Send changes in your vault to Peppermint.")
			.addToggle(t => t
				.setValue(this.plugin.settings.enablePull)
				.onChange(async (value) => {
					this.plugin.settings.enablePull = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Source folders")
			.setDesc("Comma-separated. Empty = whole vault. Always excludes .obsidian/ and the push target folder.")
			.addText(text => text
				.setPlaceholder("Notes, Projects")
				.setValue(this.plugin.settings.sourceFolders.join(", "))
				.onChange(async (value) => {
					this.plugin.settings.sourceFolders = value
						.split(",")
						.map(s => s.trim())
						.filter(Boolean);
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Pull interval (minutes)")
			.setDesc("How often to scan the vault for changes. Between 1 and 60.")
			.addSlider(s => s
				.setLimits(1, 60, 1)
				.setValue(this.plugin.settings.pullIntervalMinutes)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.pullIntervalMinutes = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Vault name")
			.setDesc("Optional label sent with each import (used for dedup on the server). Defaults to this vault's name.")
			.addText(text => text
				.setPlaceholder(this.plugin.app.vault.getName())
				.setValue(this.plugin.settings.vaultName)
				.onChange(async (value) => {
					this.plugin.settings.vaultName = value.trim();
					await this.plugin.saveSettings();
				}));

		containerEl.createEl("h2", {text: "Sync — Peppermint → vault"});

		new Setting(containerEl)
			.setName("Enable push")
			.setDesc("Write Peppermint memories into your vault. (Active once push path ships.)")
			.addToggle(t => t
				.setValue(this.plugin.settings.enablePush)
				.onChange(async (value) => {
					this.plugin.settings.enablePush = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Push target folder")
			.setDesc("Root folder for Peppermint-written files. Files here are never re-imported.")
			.addText(text => text
				.setPlaceholder("Peppermint")
				.setValue(this.plugin.settings.pushTargetFolder)
				.onChange(async (value) => {
					this.plugin.settings.pushTargetFolder = value.trim() || "Peppermint";
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Push interval (minutes)")
			.setDesc("How often to poll Peppermint for new memories.")
			.addSlider(s => s
				.setLimits(1, 60, 1)
				.setValue(this.plugin.settings.pushIntervalMinutes)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.pushIntervalMinutes = value;
					await this.plugin.saveSettings();
				}));

		containerEl.createEl("h2", {text: "@-self twin"});

		new Setting(containerEl)
			.setName("Enable @-twin")
			.setDesc("Show an @-self autocomplete in the editor that queries your own twin.")
			.addToggle(t => t
				.setValue(this.plugin.settings.enableTwin)
				.onChange(async (value) => {
					this.plugin.settings.enableTwin = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Your display name")
			.setDesc("Auto-filled from your Peppermint profile when you connect. Edit to customize.")
			.addText(text => {
				displayNameInput = text.inputEl;
				text.setPlaceholder(this.plugin.fetchedDisplayName ?? "Me")
					.setValue(this.plugin.settings.displayName)
					.onChange(async (value) => {
						this.plugin.settings.displayName = value.trim();
						await this.plugin.saveSettings();
					});
			});

		containerEl.createEl("h2", {text: "Maintenance"});

		new Setting(containerEl)
			.setName("Dry-run mode")
			.setDesc("Log sync operations without executing them.")
			.addToggle(t => t
				.setValue(this.plugin.settings.dryRun)
				.onChange(async (value) => {
					this.plugin.settings.dryRun = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName("Bulk re-import")
			.setDesc("Rescan all source folders and re-send every eligible note, ignoring the local hash cache.")
			.addButton(btn => btn
				.setButtonText("Re-import now")
				.onClick(async () => {
					btn.setDisabled(true);
					try {
						const result = await this.plugin.bulkReimport();
						new Notice(`Peppermint: imported ${result.imported}, skipped ${result.skipped}, errors ${result.errors.length}`);
					} catch (err) {
						new Notice(`Peppermint: re-import failed — ${(err as Error).message}`);
					} finally {
						btn.setDisabled(false);
					}
				}));

		new Setting(containerEl)
			.setName("Clear sync state")
			.setDesc("Delete local sync state (file hashes, push cursor). Next sync will treat everything as new. Destructive.")
			.addButton(btn => btn
				.setWarning()
				.setButtonText("Clear state")
				.onClick(() => {
					new ConfirmModal(
						this.app,
						"Clear Peppermint sync state?",
						"This deletes the local hash cache and push cursor. No data on Peppermint is affected, but the next pull will re-submit everything.",
						async () => {
							await this.plugin.clearSyncState();
							new Notice("Peppermint: sync state cleared");
						},
					).open();
				}));
	}
}

class ConfirmModal extends Modal {
	constructor(app: App, private title: string, private body: string, private onConfirm: () => Promise<void>) {
		super(app);
	}

	onOpen() {
		const {contentEl} = this;
		contentEl.createEl("h3", {text: this.title});
		contentEl.createEl("p", {text: this.body});

		const btns = contentEl.createDiv({cls: "modal-button-container"});
		const cancel = btns.createEl("button", {text: "Cancel"});
		cancel.onclick = () => this.close();
		const confirm = btns.createEl("button", {text: "Confirm", cls: "mod-warning"});
		confirm.onclick = async () => {
			await this.onConfirm();
			this.close();
		};
	}

	onClose() {
		this.contentEl.empty();
	}
}
