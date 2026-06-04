import {requestUrl, RequestUrlParam} from "obsidian";
import {AuthError, NetworkError, PeppermintApiError, RateLimitError, ServerError} from "./errors";

export interface ObsidianNotePayload {
	path: string;
	content: string;
	content_hash: string;
	tags: string[];
	modified_at?: string;
}

export interface ImportRequest {
	notes: ObsidianNotePayload[];
	vault_name: string;
}

export interface ImportResponse {
	imported: number;
	skipped: number;
	errors: string[];
}

export interface ExportedMemory {
	id: string;
	content: string;
	source: string | null;
	tags: string[];
	importance: number;
	memory_tier: string | null;
	created_at: string;
	updated_at: string;
}

export interface ExportResponse {
	memories: ExportedMemory[];
	next_cursor: string | null;
	total: number;
}

export interface AskResponse {
	response: string;
	source_count: number;
	confidence?: number | null;
	latest_memory_at?: string | null;
}

export interface ExportedFact {
	id: string;
	content: string;
	fact_family: string;
	fact_subject: string;
	tags: string[];
	importance: number;
	confidence: number;
	created_at: string;
	updated_at: string;
}

export interface FactsResponse {
	facts: ExportedFact[];
	next_cursor: string | null;
	total: number;
}

export interface ExportedSummary {
	id: string;
	summary_date: string;
	content: string;
	tags: string[];
	importance: number;
	episode_count: number;
	created_at: string;
	updated_at: string;
}

export interface SummariesResponse {
	summaries: ExportedSummary[];
	next_cursor: string | null;
	total: number;
}

export interface MeResponse {
	id: string;
	email: string;
	display_name: string | null;
	username: string | null;
}

export interface ClientConfig {
	baseUrl: string;
	apiKey: string;
	clientVersion?: string;
}

const MAX_RETRIES = 5;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];

export class PeppermintClient {
	constructor(private config: ClientConfig) {}

	updateConfig(config: ClientConfig) {
		this.config = config;
	}

	async importNotes(req: ImportRequest): Promise<ImportResponse> {
		return this.request<ImportResponse>({
			url: this.url("/obsidian/import"),
			method: "POST",
			contentType: "application/json",
			body: JSON.stringify(req),
		});
	}

	async getMemories(params: {
		since: string;
		limit?: number;
		minImportance?: number;
		tiers?: string[];
	}): Promise<ExportResponse> {
		const u = new URL(this.url("/obsidian/memories"));
		u.searchParams.set("since", params.since);
		u.searchParams.set("limit", String(params.limit ?? 200));
		if (params.minImportance !== undefined) {
			u.searchParams.set("min_importance", String(params.minImportance));
		}
		for (const tier of params.tiers ?? []) {
			u.searchParams.append("tiers", tier);
		}
		return this.request<ExportResponse>({
			url: u.toString(),
			method: "GET",
		});
	}

	async connectApiKey(adapterType = "obsidian"): Promise<void> {
		await this.request<unknown>({
			url: this.url("/integrations/connect-api-key"),
			method: "POST",
			contentType: "application/json",
			body: JSON.stringify({adapter_type: adapterType, api_key: this.config.apiKey}),
		});
	}

	async getMe(): Promise<MeResponse> {
		return this.request<MeResponse>({
			url: this.url("/user/me"),
			method: "GET",
		});
	}

	async askTwin(question: string): Promise<AskResponse> {
		return this.request<AskResponse>({
			url: this.url("/obsidian/ask"),
			method: "POST",
			contentType: "application/json",
			body: JSON.stringify({question}),
		});
	}

	async getFacts(params: {since: string; limit?: number}): Promise<FactsResponse> {
		const u = new URL(this.url("/obsidian/facts"));
		u.searchParams.set("since", params.since);
		u.searchParams.set("limit", String(params.limit ?? 200));
		return this.request<FactsResponse>({url: u.toString(), method: "GET"});
	}

	async getSummaries(params: {since: string; limit?: number}): Promise<SummariesResponse> {
		const u = new URL(this.url("/obsidian/summaries"));
		u.searchParams.set("since", params.since);
		u.searchParams.set("limit", String(params.limit ?? 100));
		return this.request<SummariesResponse>({url: u.toString(), method: "GET"});
	}

	private url(path: string): string {
		const base = this.config.baseUrl.replace(/\/$/, "");
		return base + path;
	}

	private get isLocal(): boolean {
		return this.config.baseUrl.includes("localhost") || this.config.baseUrl.includes("127.0.0.1");
	}

	private async request<T>(params: RequestUrlParam): Promise<T> {
		const headers: Record<string, string> = {...(params.headers ?? {})};
		if (this.config.clientVersion) {
			headers["X-Peppermint-Client"] = `obsidian-plugin/${this.config.clientVersion}`;
		}
		if (!this.isLocal) {
			headers["Authorization"] = `Bearer ${this.config.apiKey}`;
		}

		let attempt = 0;
		// Retry on network errors, 429s (with Retry-After honored), and 5xx.
		// 401 fails fast — a bad key won't get better by retrying.
		while (true) {
			try {
				const res = await requestUrl({...params, headers, throw: false});

				if (res.status >= 200 && res.status < 300) {
					return res.json as T;
				}
				if (res.status === 401) {
					throw new AuthError(
						this.isLocal
							? "Local server rejected the request. Make sure the Peppermint app is running."
							: readErrorMessage(res.text) ?? "API key invalid or expired",
					);
				}
				if (res.status === 429) {
					const retryAfter = parseRetryAfter(res.headers) ?? backoffSeconds(attempt);
					if (attempt >= MAX_RETRIES) {
						throw new RateLimitError(retryAfter);
					}
					await sleep(retryAfter * 1000);
					attempt++;
					continue;
				}
				if (res.status >= 500) {
					if (attempt >= MAX_RETRIES) {
						throw new ServerError(res.status, readErrorMessage(res.text) ?? "Peppermint server error");
					}
					await sleep(backoffMs(attempt));
					attempt++;
					continue;
				}
				throw new PeppermintApiError(readErrorMessage(res.text) ?? `Unexpected status ${res.status}`, res.status);
			} catch (err) {
				if (err instanceof PeppermintApiError) throw err;
				if (attempt >= MAX_RETRIES) throw new NetworkError((err as Error).message);
				await sleep(backoffMs(attempt));
				attempt++;
			}
		}
	}
}

function parseRetryAfter(headers: Record<string, string>): number | null {
	const raw = headers["retry-after"] ?? headers["Retry-After"];
	if (!raw) return null;
	const n = Number(raw);
	return Number.isFinite(n) && n >= 0 ? n : null;
}

function readErrorMessage(text: string | undefined): string | null {
	if (!text) return null;
	try {
		const parsed = JSON.parse(text);
		if (typeof parsed === "object" && parsed !== null) {
			const detail = (parsed as Record<string, unknown>).detail ?? (parsed as Record<string, unknown>).error;
			if (typeof detail === "string") return detail;
		}
	} catch {
		// fall through to raw text
	}
	return text.slice(0, 500);
}

function backoffMs(attempt: number): number {
	const idx = Math.min(attempt, BACKOFF_MS.length - 1);
	return BACKOFF_MS[idx] ?? 30_000;
}

function backoffSeconds(attempt: number): number {
	return Math.ceil(backoffMs(attempt) / 1000);
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}
