import {ExportedFact, ExportedMemory, ExportedSummary, ObsidianNotePayload} from "../api/client";

export interface ParsedNote {
	frontmatter: Record<string, unknown>;
	body: string;
}

const FRONTMATTER_FENCE = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/;

export function parseFrontmatter(content: string): ParsedNote {
	const match = FRONTMATTER_FENCE.exec(content);
	if (!match || match[1] === undefined) return {frontmatter: {}, body: content};
	const body = content.slice(match[0].length);
	const frontmatter = parseYamlBlock(match[1]);
	return {frontmatter, body};
}

// Minimal YAML parser — Obsidian frontmatter is plain `key: value` and simple
// list forms (`tags: [a, b]` or `- item`). We deliberately avoid pulling a
// YAML dependency; falling back to raw body on unparseable input is safer than
// crashing the sync loop.
function parseYamlBlock(raw: string): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	const lines = raw.split("\n");
	let currentListKey: string | null = null;
	for (const line of lines) {
		if (!line.trim()) continue;
		const listItem = /^\s*-\s+(.+)\s*$/.exec(line);
		if (listItem && listItem[1] !== undefined && currentListKey) {
			const arr = out[currentListKey] as unknown[];
			arr.push(stripQuotes(listItem[1]));
			continue;
		}
		const kv = /^([A-Za-z0-9_\-]+)\s*:\s*(.*)$/.exec(line);
		if (!kv) continue;
		const key = kv[1];
		const rawValue = kv[2];
		if (key === undefined || rawValue === undefined) continue;
		const value = rawValue.trim();
		if (value === "") {
			out[key] = [];
			currentListKey = key;
			continue;
		}
		currentListKey = null;
		if (value.startsWith("[") && value.endsWith("]")) {
			out[key] = value.slice(1, -1)
				.split(",")
				.map(s => stripQuotes(s.trim()))
				.filter(Boolean);
			continue;
		}
		out[key] = stripQuotes(value);
	}
	return out;
}

function stripQuotes(s: string): string {
	if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) {
		return s.slice(1, -1);
	}
	return s;
}

export function extractTags(frontmatter: Record<string, unknown>): string[] {
	const raw = frontmatter.tags;
	if (Array.isArray(raw)) {
		return raw.filter((t): t is string => typeof t === "string" && t.length > 0);
	}
	if (typeof raw === "string" && raw.length > 0) {
		return raw.split(/[\s,]+/).filter(Boolean);
	}
	return [];
}

export function hasPeppermintId(frontmatter: Record<string, unknown>): boolean {
	return typeof frontmatter.peppermint_id === "string" && frontmatter.peppermint_id.length > 0;
}

export async function sha256Hex(content: string): Promise<string> {
	const bytes = new TextEncoder().encode(content);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest))
		.map(b => b.toString(16).padStart(2, "0"))
		.join("");
}

export async function buildNotePayload(path: string, content: string, modifiedMs: number): Promise<ObsidianNotePayload> {
	const parsed = parseFrontmatter(content);
	const tags = extractTags(parsed.frontmatter);
	const hash = await sha256Hex(content);
	return {
		path,
		content,
		content_hash: hash,
		tags,
		modified_at: new Date(modifiedMs).toISOString(),
	};
}

// ---------------------------------------------------------------------------
// Push side — rendering memories into vault markdown
// ---------------------------------------------------------------------------

export type RenderedType = "memory" | "fact" | "summary";

const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

export function mapMemoryTier(memory: ExportedMemory): RenderedType {
	if (memory.memory_tier === "profile") return "fact";
	if (memory.memory_tier === "summary" || memory.source === "daily_summary") return "summary";
	return "memory";
}

export function folderFor(memory: ExportedMemory, pushTarget: string): string {
	return folderForType(mapMemoryTier(memory), pushTarget);
}

export function folderForType(type: RenderedType, pushTarget: string): string {
	const root = pushTarget.replace(/\/+$/, "") || "Peppermint";
	switch (type) {
		case "fact": return `${root}/Facts`;
		case "summary": return `${root}/Summaries`;
		case "memory":
		default: return `${root}/Memories`;
	}
}

export function slugify(input: string, maxLen = 60): string {
	const base = input
		.toLowerCase()
		.replace(/[`*_~]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	if (!base) return "untitled";
	if (base.length <= maxLen) return base;
	const clipped = base.slice(0, maxLen).replace(/-+$/, "");
	return clipped || "untitled";
}

export function extractTitle(memory: ExportedMemory): string {
	const body = stripFrontmatterForPreview(memory.content);
	const heading = /^\s*#\s+(.+?)\s*$/m.exec(body);
	if (heading && heading[1]) return heading[1].trim();
	const firstLine = body.split(/\r?\n/).map(l => l.trim()).find(l => l.length > 0);
	if (firstLine) return firstLine.slice(0, 60);
	return "untitled";
}

function stripFrontmatterForPreview(content: string): string {
	const parsed = parseFrontmatter(content);
	return parsed.body;
}

export function filenameFor(memory: ExportedMemory): string {
	const date = memory.created_at.slice(0, 10); // YYYY-MM-DD from ISO
	const slug = slugify(extractTitle(memory));
	return `${date}-${slug}.md`;
}

// Returns the base {folder, filename} for a memory, without collision handling.
// Collision resolution is the caller's responsibility — see push.ts.
export function pathFor(memory: ExportedMemory, pushTarget: string): {folder: string; filename: string; path: string} {
	const folder = folderFor(memory, pushTarget);
	const filename = filenameFor(memory);
	return {folder, filename, path: `${folder}/${filename}`};
}

export function emitFrontmatter(obj: Record<string, unknown>): string {
	const lines: string[] = ["---"];
	for (const [key, value] of Object.entries(obj)) {
		if (value === undefined || value === null) continue;
		if (Array.isArray(value)) {
			const rendered = value
				.map(v => typeof v === "string" ? yamlString(v) : String(v))
				.join(", ");
			lines.push(`${key}: [${rendered}]`);
		} else if (typeof value === "string") {
			lines.push(`${key}: ${yamlString(value)}`);
		} else {
			lines.push(`${key}: ${String(value)}`);
		}
	}
	lines.push("---", "");
	return lines.join("\n");
}

function yamlString(s: string): string {
	// Quote if it contains YAML-sensitive chars or leading/trailing whitespace.
	if (/^[\s\-:&*!|>%@#`]|[:#][\s]|[\n\r]/.test(s) || /\s$/.test(s)) {
		return JSON.stringify(s);
	}
	return s;
}

export function renderMemoryMarkdown(
	memory: ExportedMemory,
	opts: {idToPath: Record<string, string>; selfPath?: string} = {idToPath: {}},
): string {
	const type = mapMemoryTier(memory);
	const frontmatter = emitFrontmatter({
		peppermint_id: memory.id,
		type,
		created: memory.created_at,
		updated: memory.updated_at,
		source: memory.source ?? "",
		tags: memory.tags,
		importance: memory.importance,
	});
	const body = resolveWikilinks(memory.content, opts.idToPath, opts.selfPath ?? "");
	return `${frontmatter}${body.trimStart()}\n`;
}

export function renderFactMarkdown(
	fact: ExportedFact,
	opts: {idToPath: Record<string, string>; selfPath?: string} = {idToPath: {}},
): string {
	const frontmatter = emitFrontmatter({
		peppermint_id: fact.id,
		type: "fact",
		created: fact.created_at,
		updated: fact.updated_at,
		fact_family: fact.fact_family,
		fact_subject: fact.fact_subject,
		tags: fact.tags,
		importance: fact.importance,
		confidence: fact.confidence,
	});
	const body = resolveWikilinks(fact.content, opts.idToPath, opts.selfPath ?? "");
	return `${frontmatter}${body.trimStart()}\n`;
}

export function renderSummaryMarkdown(
	summary: ExportedSummary,
	opts: {idToPath: Record<string, string>; selfPath?: string} = {idToPath: {}},
): string {
	const frontmatter = emitFrontmatter({
		peppermint_id: summary.id,
		type: "summary",
		summary_date: summary.summary_date,
		created: summary.created_at,
		updated: summary.updated_at,
		tags: summary.tags,
		importance: summary.importance,
		episode_count: summary.episode_count,
	});
	const body = resolveWikilinks(summary.content, opts.idToPath, opts.selfPath ?? "");
	return `${frontmatter}${body.trimStart()}\n`;
}

export function factFilenameFor(fact: ExportedFact): string {
	const date = (fact.created_at ?? "").slice(0, 10);
	const slug = slugify(firstLine(fact.content) || "fact");
	return `${date}-${slug}.md`;
}

export function summaryFilenameFor(summary: ExportedSummary): string {
	const date = summary.summary_date || (summary.created_at ?? "").slice(0, 10);
	return `${date}-daily-summary.md`;
}

function firstLine(content: string): string {
	const line = content.split(/\r?\n/).map(l => l.trim()).find(l => l.length > 0);
	return line ? line.slice(0, 60) : "";
}

// Rewrites bare UUIDs in the body to [[wikilink]] when they resolve against
// idToPath. A memory that references its own id is left untouched — the file
// name IS its identity, no need to self-link.
export function resolveWikilinks(body: string, idToPath: Record<string, string>, selfPath: string): string {
	return body.replace(UUID_REGEX, (match) => {
		const path = idToPath[match.toLowerCase()];
		if (!path) return match;
		if (path === selfPath) return match;
		const basename = path.split("/").pop() ?? path;
		const linkTarget = basename.endsWith(".md") ? basename.slice(0, -3) : basename;
		return `[[${linkTarget}]]`;
	});
}

