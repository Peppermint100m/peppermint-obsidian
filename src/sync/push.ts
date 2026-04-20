import {Vault} from "obsidian";
import {ExportedFact, ExportedMemory, ExportedSummary, PeppermintClient} from "../api/client";
import {AuthError, NetworkError, RateLimitError} from "../api/errors";
import {CURATION_POLICY, PluginSettings} from "../settings";
import {StatusReporter} from "../ui/sync-status";
import {decideWrite} from "./conflict";
import {StateStore, SyncState} from "./state";
import {
	factFilenameFor,
	filenameFor,
	folderFor,
	folderForType,
	renderFactMarkdown,
	renderMemoryMarkdown,
	renderSummaryMarkdown,
	sha256Hex,
	summaryFilenameFor,
} from "./transform";

const MEMORIES_BATCH_LIMIT = 200;
const FACTS_BATCH_LIMIT = 200;
const SUMMARIES_BATCH_LIMIT = 100;
const MAX_PAGES_PER_RUN = 20;

export interface PushResult {
	fetched: number;
	written: number;
	appended: number;
	skipped: number;
	errors: string[];
}

// Per-stream write instructions: how to id each item, where it goes on disk,
// and how to render it to markdown. Keeps the batch-write machinery generic
// across memories / facts / summaries.
interface WriteSpec<T> {
	getId: (item: T) => string;
	getFolder: (item: T, pushTarget: string) => string;
	getFilename: (item: T) => string;
	render: (item: T, opts: {idToPath: Record<string, string>; selfPath: string}) => string;
}

const memorySpec: WriteSpec<ExportedMemory> = {
	getId: m => m.id,
	getFolder: (m, target) => folderFor(m, target),
	getFilename: m => filenameFor(m),
	render: (m, opts) => renderMemoryMarkdown(m, opts),
};

const factSpec: WriteSpec<ExportedFact> = {
	getId: f => f.id,
	getFolder: (_f, target) => folderForType("fact", target),
	getFilename: f => factFilenameFor(f),
	render: (f, opts) => renderFactMarkdown(f, opts),
};

const summarySpec: WriteSpec<ExportedSummary> = {
	getId: s => s.id,
	getFolder: (_s, target) => folderForType("summary", target),
	getFilename: s => summaryFilenameFor(s),
	render: (s, opts) => renderSummaryMarkdown(s, opts),
};

export class Pusher {
	constructor(
		private vault: Vault,
		private client: PeppermintClient,
		private state: StateStore,
		private getSettings: () => PluginSettings,
		private report: StatusReporter = () => {},
	) {}

	async run(): Promise<PushResult> {
		const settings = this.getSettings();
		const result: PushResult = {fetched: 0, written: 0, appended: 0, skipped: 0, errors: []};
		if (!settings.enablePush) return result;
		if (!settings.apiKey) throw new AuthError("API key is not set");

		this.report("push", {state: "syncing"});

		let syncState = await this.state.load();

		try {
			syncState = await this.pushMemories(syncState, settings, result);
			syncState = await this.pushFacts(syncState, settings, result);
			syncState = await this.pushSummaries(syncState, settings, result);
		} catch (err) {
			this.reportError(err);
			throw err;
		}

		await this.state.save(syncState);
		this.report("push", {state: "ok", lastAt: new Date(), message: null});
		return result;
	}

	private async pushMemories(state: SyncState, settings: PluginSettings, result: PushResult): Promise<SyncState> {
		let cursor = state.push.cursor ?? new Date(0).toISOString();
		for (let page = 0; page < MAX_PAGES_PER_RUN; page++) {
			const batch = await this.client.getMemories({
				since: cursor,
				limit: MEMORIES_BATCH_LIMIT,
				minImportance: CURATION_POLICY.minImportance,
				tiers: [...CURATION_POLICY.tiers],
			});
			if (batch.memories.length === 0) break;
			result.fetched += batch.memories.length;

			state = await this.writeBatch(batch.memories, state, settings, result, memorySpec);

			const nextCursor = batch.next_cursor ?? null;
			if (!nextCursor || nextCursor === cursor) break;
			cursor = nextCursor;
			state.push.cursor = cursor;
			await this.state.save(state);
			if (batch.memories.length < MEMORIES_BATCH_LIMIT) break;
		}
		return state;
	}

	private async pushFacts(state: SyncState, settings: PluginSettings, result: PushResult): Promise<SyncState> {
		let cursor = state.push.factsCursor ?? new Date(0).toISOString();
		for (let page = 0; page < MAX_PAGES_PER_RUN; page++) {
			const batch = await this.client.getFacts({since: cursor, limit: FACTS_BATCH_LIMIT});
			if (batch.facts.length === 0) break;
			result.fetched += batch.facts.length;

			state = await this.writeBatch(batch.facts, state, settings, result, factSpec);

			const nextCursor = batch.next_cursor ?? null;
			if (!nextCursor || nextCursor === cursor) break;
			cursor = nextCursor;
			state.push.factsCursor = cursor;
			await this.state.save(state);
			if (batch.facts.length < FACTS_BATCH_LIMIT) break;
		}
		return state;
	}

	private async pushSummaries(state: SyncState, settings: PluginSettings, result: PushResult): Promise<SyncState> {
		let cursor = state.push.summariesCursor ?? new Date(0).toISOString();
		for (let page = 0; page < MAX_PAGES_PER_RUN; page++) {
			const batch = await this.client.getSummaries({since: cursor, limit: SUMMARIES_BATCH_LIMIT});
			if (batch.summaries.length === 0) break;
			result.fetched += batch.summaries.length;

			state = await this.writeBatch(batch.summaries, state, settings, result, summarySpec);

			const nextCursor = batch.next_cursor ?? null;
			if (!nextCursor || nextCursor === cursor) break;
			cursor = nextCursor;
			state.push.summariesCursor = cursor;
			await this.state.save(state);
			if (batch.summaries.length < SUMMARIES_BATCH_LIMIT) break;
		}
		return state;
	}

	private reportError(err: unknown): void {
		if (err instanceof AuthError) {
			this.report("push", {state: "error", message: "API key invalid"});
		} else if (err instanceof RateLimitError) {
			this.report("push", {state: "rate-limited", message: `retry in ${err.retryAfterSeconds}s`});
		} else if (err instanceof NetworkError) {
			this.report("push", {state: "offline", message: "offline — retrying"});
		} else {
			this.report("push", {state: "error", message: (err as Error).message});
		}
	}

	// Two-pass write: reserve all paths first, then render+write so same-batch
	// forward references (item A → item B in the same page) resolve into
	// wikilinks rather than raw UUIDs.
	private async writeBatch<T>(
		items: T[],
		state: SyncState,
		settings: PluginSettings,
		result: PushResult,
		spec: WriteSpec<T>,
	): Promise<SyncState> {
		const pushTarget = settings.pushTargetFolder || "Peppermint";
		const idToPath = {...state.push.idToPath};

		const paths: Record<string, string> = {};
		for (const item of items) {
			const id = spec.getId(item);
			const folder = spec.getFolder(item, pushTarget);
			const baseName = spec.getFilename(item);
			const path = await this.reservePath(id, folder, baseName, state, idToPath);
			paths[id] = path;
			idToPath[id.toLowerCase()] = path;
		}

		if (settings.dryRun) {
			result.skipped += items.length;
			state.push.idToPath = idToPath;
			return state;
		}

		for (const item of items) {
			const id = spec.getId(item);
			const path = paths[id];
			if (!path) continue;
			try {
				const rendered = spec.render(item, {idToPath, selfPath: path});
				const outcome = await this.writeOne(path, rendered, state);
				state.push.writtenFiles[path] = outcome.hash;
				if (outcome.decision === "append") result.appended++;
				else result.written++;
			} catch (err) {
				result.errors.push(`${path}: ${(err as Error).message}`);
			}
		}

		state.push.idToPath = idToPath;
		return state;
	}

	private async reservePath(
		id: string,
		folder: string,
		baseName: string,
		state: SyncState,
		idToPathSoFar: Record<string, string>,
	): Promise<string> {
		const existingForId = state.push.idToPath[id] ?? state.push.idToPath[id.toLowerCase()];
		if (existingForId) return existingForId;

		const basePath = `${folder}/${baseName}`;
		const owners = new Set<string>([
			...Object.values(state.push.idToPath),
			...Object.values(idToPathSoFar),
		]);
		if (!owners.has(basePath)) return basePath;

		const suffix = id.replace(/-/g, "").slice(0, 8);
		const dot = baseName.lastIndexOf(".");
		const stem = dot >= 0 ? baseName.slice(0, dot) : baseName;
		const ext = dot >= 0 ? baseName.slice(dot) : "";
		return `${folder}/${stem}-${suffix}${ext}`;
	}

	private async writeOne(
		path: string,
		rendered: string,
		state: SyncState,
	): Promise<{decision: "create" | "overwrite" | "append"; hash: string}> {
		const adapter = this.vault.adapter;
		const folder = path.slice(0, path.lastIndexOf("/"));
		if (folder && !(await adapter.exists(folder))) {
			await adapter.mkdir(folder);
		}

		const existed = await adapter.exists(path);
		const existing = existed ? await adapter.read(path) : null;
		const existingHash = existing !== null ? await sha256Hex(existing) : null;
		const lastWrittenHash = state.push.writtenFiles[path] ?? null;

		const decision = decideWrite(
			existing !== null && existingHash !== null ? {content: existing, hash: existingHash} : null,
			lastWrittenHash,
			rendered,
		);

		await adapter.write(path, decision.content);
		const hash = await sha256Hex(decision.content);
		return {decision: decision.kind, hash};
	}
}
