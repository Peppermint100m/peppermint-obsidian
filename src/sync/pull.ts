import {TFile, Vault} from "obsidian";
import {ImportResponse, PeppermintClient} from "../api/client";
import {AuthError, NetworkError, RateLimitError} from "../api/errors";
import {PluginSettings} from "../settings";
import {StatusReporter} from "../ui/sync-status";
import {StateStore, SyncState} from "./state";
import {buildNotePayload, hasPeppermintId, parseFrontmatter} from "./transform";

const MAX_BATCH_SIZE = 100;
const RATE_LIMIT_PER_MINUTE = 30;
const MIN_DELAY_BETWEEN_BATCHES_MS = Math.ceil(60_000 / RATE_LIMIT_PER_MINUTE);

export interface PullResult {
	scanned: number;
	submitted: number;
	imported: number;
	skipped: number;
	errors: string[];
}

export class Puller {
	constructor(
		private vault: Vault,
		private client: PeppermintClient,
		private state: StateStore,
		private getSettings: () => PluginSettings,
		private report: StatusReporter = () => {},
	) {}

	async run(opts: {force?: boolean} = {}): Promise<PullResult> {
		const settings = this.getSettings();
		if (!settings.enablePull) {
			return {scanned: 0, submitted: 0, imported: 0, skipped: 0, errors: []};
		}
		if (!settings.apiKey) {
			throw new AuthError("API key is not set");
		}

		this.report("pull", {state: "syncing"});

		const syncState = await this.state.load();
		const fileHashes = opts.force ? {} : syncState.pull.fileHashes;

		const candidates = await this.collectCandidates(settings);
		const changed = await this.filterChanged(candidates, fileHashes);

		let imported = 0;
		let skipped = 0;
		const errors: string[] = [];

		for (let i = 0; i < changed.length; i += MAX_BATCH_SIZE) {
			const batch = changed.slice(i, i + MAX_BATCH_SIZE);
			const payloads = await Promise.all(
				batch.map(c => buildNotePayload(c.file.path, c.content, c.file.stat.mtime)),
			);

			let response: ImportResponse;
			try {
				response = await this.client.importNotes({
					notes: payloads,
					vault_name: settings.vaultName || this.vault.getName(),
				});
			} catch (err) {
				this.reportError(err);
				throw err;
			}

			imported += response.imported;
			skipped += response.skipped;
			errors.push(...response.errors);

			for (let j = 0; j < batch.length; j++) {
				const candidate = batch[j];
				const payload = payloads[j];
				if (!candidate || !payload) continue;
				fileHashes[candidate.file.path] = payload.content_hash;
			}

			if (i + MAX_BATCH_SIZE < changed.length) {
				await sleep(MIN_DELAY_BETWEEN_BATCHES_MS);
			}
		}

		const now = new Date();
		const nextState: SyncState = {
			...syncState,
			pull: {
				lastSync: now.toISOString(),
				fileHashes,
			},
		};
		await this.state.save(nextState);
		this.report("pull", {state: "ok", lastAt: now, message: null});

		return {
			scanned: candidates.length,
			submitted: changed.length,
			imported,
			skipped,
			errors,
		};
	}

	private reportError(err: unknown): void {
		if (err instanceof AuthError) {
			this.report("pull", {state: "error", message: "API key invalid"});
		} else if (err instanceof RateLimitError) {
			this.report("pull", {state: "rate-limited", message: `retry in ${err.retryAfterSeconds}s`});
		} else if (err instanceof NetworkError) {
			this.report("pull", {state: "offline", message: "offline — retrying"});
		} else {
			this.report("pull", {state: "error", message: (err as Error).message});
		}
	}

	private async collectCandidates(settings: PluginSettings): Promise<Candidate[]> {
		const files = this.vault.getMarkdownFiles();
		const pushTarget = normalizeFolder(settings.pushTargetFolder);
		const includeRoots = (settings.sourceFolders ?? [])
			.map(normalizeFolder)
			.filter(f => f.length > 0);

		const candidates: Candidate[] = [];
		for (const file of files) {
			if (shouldSkip(file, includeRoots, pushTarget)) continue;
			const content = await this.vault.cachedRead(file);
			const parsed = parseFrontmatter(content);
			if (hasPeppermintId(parsed.frontmatter)) continue;
			candidates.push({file, content});
		}
		return candidates;
	}

	private async filterChanged(candidates: Candidate[], fileHashes: Record<string, string>): Promise<Candidate[]> {
		const changed: Candidate[] = [];
		for (const c of candidates) {
			const {sha256Hex} = await import("./transform");
			const hash = await sha256Hex(c.content);
			if (fileHashes[c.file.path] !== hash) {
				changed.push(c);
			}
		}
		return changed;
	}

}

interface Candidate {
	file: TFile;
	content: string;
}

function shouldSkip(file: TFile, includeRoots: string[], pushTarget: string): boolean {
	const path = file.path;
	if (path.startsWith(".obsidian/")) return true;
	if (pushTarget && (path === pushTarget || path.startsWith(pushTarget + "/"))) return true;
	if (includeRoots.length === 0) return false;
	return !includeRoots.some(root => path === root || path.startsWith(root + "/"));
}

function normalizeFolder(folder: string): string {
	return (folder ?? "").replace(/^\/+|\/+$/g, "");
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}
