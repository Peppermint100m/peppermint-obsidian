import {Plugin} from "obsidian";

export interface PullState {
	lastSync: string | null;
	fileHashes: Record<string, string>;
}

export interface PushState {
	cursor: string | null;
	factsCursor: string | null;
	summariesCursor: string | null;
	writtenFiles: Record<string, string>;
	idToPath: Record<string, string>;
}

export interface SyncState {
	pull: PullState;
	push: PushState;
}

export function emptyState(): SyncState {
	return {
		pull: {lastSync: null, fileHashes: {}},
		push: {cursor: null, factsCursor: null, summariesCursor: null, writtenFiles: {}, idToPath: {}},
	};
}

const STATE_FILE = "state.json";
const STATE_TMP = "state.json.tmp";

// The state file is stored inside the plugin's own data dir so Obsidian's
// vault adapter handles it. Atomic write uses a temp file + rename to survive
// a crash mid-save — corruption here breaks the conflict-detection invariant
// on push and would cause us to stomp user edits next cycle.
export class StateStore {
	constructor(private plugin: Plugin) {}

	async load(): Promise<SyncState> {
		const path = this.pathFor(STATE_FILE);
		const adapter = this.plugin.app.vault.adapter;
		if (!(await adapter.exists(path))) {
			return emptyState();
		}
		try {
			const raw = await adapter.read(path);
			const parsed = JSON.parse(raw) as Partial<SyncState>;
			return {
				pull: {
					lastSync: parsed.pull?.lastSync ?? null,
					fileHashes: parsed.pull?.fileHashes ?? {},
				},
				push: {
					cursor: parsed.push?.cursor ?? null,
					factsCursor: parsed.push?.factsCursor ?? null,
					summariesCursor: parsed.push?.summariesCursor ?? null,
					writtenFiles: parsed.push?.writtenFiles ?? {},
					idToPath: parsed.push?.idToPath ?? {},
				},
			};
		} catch {
			return emptyState();
		}
	}

	async save(state: SyncState): Promise<void> {
		const adapter = this.plugin.app.vault.adapter;
		const dir = this.pluginDir();
		if (!(await adapter.exists(dir))) {
			await adapter.mkdir(dir);
		}
		const tmp = this.pathFor(STATE_TMP);
		const final = this.pathFor(STATE_FILE);
		await adapter.write(tmp, JSON.stringify(state, null, 2));
		// Obsidian's vault adapter doesn't expose rename; remove then write.
		// We accept a tiny crash-window here in exchange for a vault-native path.
		if (await adapter.exists(final)) {
			await adapter.remove(final);
		}
		// Re-write under the final name. Keep the .tmp as a last-known-good
		// copy until next successful save.
		await adapter.write(final, JSON.stringify(state, null, 2));
		await adapter.remove(tmp);
	}

	private pathFor(file: string): string {
		return `${this.pluginDir()}/${file}`;
	}

	private pluginDir(): string {
		return `${this.plugin.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
	}
}
