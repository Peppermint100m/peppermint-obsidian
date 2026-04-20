import {describe, expect, it} from "vitest";
import {
	emitFrontmatter,
	extractTitle,
	factFilenameFor,
	filenameFor,
	folderFor,
	folderForType,
	mapMemoryTier,
	parseFrontmatter,
	pathFor,
	renderFactMarkdown,
	renderMemoryMarkdown,
	renderSummaryMarkdown,
	resolveWikilinks,
	slugify,
	summaryFilenameFor,
} from "../src/sync/transform";
import type {ExportedFact, ExportedMemory, ExportedSummary} from "../src/api/client";

function makeMemory(overrides: Partial<ExportedMemory> = {}): ExportedMemory {
	return {
		id: "11111111-2222-3333-4444-555555555555",
		content: "Memory body",
		source: "screen",
		tags: ["tag1"],
		importance: 0.5,
		memory_tier: "episode",
		created_at: "2026-04-17T09:30:00Z",
		updated_at: "2026-04-17T09:30:00Z",
		...overrides,
	};
}

describe("slugify", () => {
	it("kebab-cases and lowercases", () => {
		expect(slugify("Hello World")).toBe("hello-world");
	});
	it("drops markdown punctuation", () => {
		expect(slugify("**bold** text")).toBe("bold-text");
	});
	it("caps length at max", () => {
		const long = "a".repeat(120);
		expect(slugify(long, 60)).toHaveLength(60);
	});
	it("falls back to 'untitled' on empty input", () => {
		expect(slugify("")).toBe("untitled");
		expect(slugify("!!!")).toBe("untitled");
	});
});

describe("extractTitle", () => {
	it("prefers the first H1", () => {
		const mem = makeMemory({content: "intro\n# Real title\n\nmore"});
		expect(extractTitle(mem)).toBe("Real title");
	});
	it("falls back to first non-empty line", () => {
		const mem = makeMemory({content: "\n\nfirst line\nsecond"});
		expect(extractTitle(mem)).toBe("first line");
	});
	it("handles frontmatter-prefixed content", () => {
		const mem = makeMemory({content: "---\nkey: value\n---\n# actual title"});
		expect(extractTitle(mem)).toBe("actual title");
	});
});

describe("folderFor", () => {
	it("routes episode tier to Memories", () => {
		expect(folderFor(makeMemory({memory_tier: "episode"}), "Peppermint")).toBe("Peppermint/Memories");
	});
	it("routes profile tier to Facts", () => {
		expect(folderFor(makeMemory({memory_tier: "profile"}), "Peppermint")).toBe("Peppermint/Facts");
	});
	it("routes daily_summary source to Summaries", () => {
		expect(folderFor(makeMemory({source: "daily_summary"}), "Peppermint")).toBe("Peppermint/Summaries");
	});
	it("honors a non-default push-target root", () => {
		expect(folderFor(makeMemory(), "Notes/Peppermint")).toBe("Notes/Peppermint/Memories");
	});
});

describe("filenameFor / pathFor", () => {
	it("prefixes YYYY-MM-DD from created_at", () => {
		const mem = makeMemory({created_at: "2026-04-17T09:30:00Z", content: "# Standup Notes"});
		expect(filenameFor(mem)).toBe("2026-04-17-standup-notes.md");
	});
	it("pathFor combines folder + filename", () => {
		const mem = makeMemory({created_at: "2026-04-17T09:30:00Z", content: "# Q2 Plan"});
		expect(pathFor(mem, "Peppermint").path).toBe("Peppermint/Memories/2026-04-17-q2-plan.md");
	});
});

describe("emitFrontmatter", () => {
	it("emits scalars and arrays", () => {
		const out = emitFrontmatter({name: "value", tags: ["a", "b"], count: 3});
		expect(out).toContain("name: value");
		expect(out).toContain("tags: [a, b]");
		expect(out).toContain("count: 3");
		expect(out.startsWith("---\n")).toBe(true);
		expect(out.endsWith("---\n")).toBe(true);
	});
	it("quotes strings that would otherwise parse ambiguously", () => {
		const out = emitFrontmatter({value: ":leading-colon"});
		expect(out).toContain('value: ":leading-colon"');
	});
	it("skips undefined/null fields", () => {
		const out = emitFrontmatter({keep: "yes", drop: undefined, nada: null});
		expect(out).toContain("keep: yes");
		expect(out).not.toContain("drop");
		expect(out).not.toContain("nada");
	});
});

describe("parseFrontmatter round-trip", () => {
	it("parses tags emitted as inline list", () => {
		const emitted = emitFrontmatter({tags: ["pricing", "async"]});
		const parsed = parseFrontmatter(emitted + "body");
		expect(parsed.frontmatter.tags).toEqual(["pricing", "async"]);
	});
});

describe("renderMemoryMarkdown", () => {
	it("emits v1 frontmatter schema with body appended", () => {
		const mem = makeMemory({content: "# Title\n\nBody prose"});
		const out = renderMemoryMarkdown(mem);
		expect(out).toContain("peppermint_id: 11111111-2222-3333-4444-555555555555");
		expect(out).toContain("type: memory");
		expect(out).toContain("source: screen");
		expect(out).toContain("importance: 0.5");
		expect(out).toContain("tags: [tag1]");
		expect(out).toContain("# Title");
		expect(out).toContain("Body prose");
	});
	it("maps profile tier to type: fact", () => {
		const mem = makeMemory({memory_tier: "profile", content: "user prefers pnpm"});
		const out = renderMemoryMarkdown(mem);
		expect(out).toContain("type: fact");
	});
});

describe("mapMemoryTier", () => {
	it("defaults to memory", () => {
		expect(mapMemoryTier(makeMemory({memory_tier: null}))).toBe("memory");
	});
	it("profile → fact", () => {
		expect(mapMemoryTier(makeMemory({memory_tier: "profile"}))).toBe("fact");
	});
});

describe("folderForType", () => {
	it("routes fact type to Facts folder", () => {
		expect(folderForType("fact", "Peppermint")).toBe("Peppermint/Facts");
	});
	it("routes summary type to Summaries folder", () => {
		expect(folderForType("summary", "Peppermint")).toBe("Peppermint/Summaries");
	});
	it("routes memory type to Memories folder", () => {
		expect(folderForType("memory", "Peppermint")).toBe("Peppermint/Memories");
	});
});

function makeFact(overrides: Partial<ExportedFact> = {}): ExportedFact {
	return {
		id: "aaaaaaaa-1111-2222-3333-444444444444",
		content: "Prefers pnpm over npm",
		fact_family: "preference",
		fact_subject: "current_user",
		tags: ["tooling"],
		importance: 0.7,
		confidence: 0.95,
		created_at: "2026-04-17T10:00:00Z",
		updated_at: "2026-04-17T10:00:00Z",
		...overrides,
	};
}

function makeSummary(overrides: Partial<ExportedSummary> = {}): ExportedSummary {
	return {
		id: "bbbbbbbb-1111-2222-3333-444444444444",
		summary_date: "2026-04-16",
		content: "Worked on the Obsidian plugin backend.",
		tags: ["peppermint", "obsidian"],
		importance: 0.6,
		episode_count: 23,
		created_at: "2026-04-16T23:00:00Z",
		updated_at: "2026-04-16T23:00:00Z",
		...overrides,
	};
}

describe("factFilenameFor", () => {
	it("uses created_at date + slug of content", () => {
		const f = makeFact({content: "Prefers pnpm over npm", created_at: "2026-04-17T10:00:00Z"});
		expect(factFilenameFor(f)).toBe("2026-04-17-prefers-pnpm-over-npm.md");
	});
	it("falls back to 'fact' when content is empty", () => {
		const f = makeFact({content: "", created_at: "2026-04-17T10:00:00Z"});
		expect(factFilenameFor(f)).toBe("2026-04-17-fact.md");
	});
});

describe("summaryFilenameFor", () => {
	it("uses summary_date prefix + daily-summary suffix", () => {
		expect(summaryFilenameFor(makeSummary({summary_date: "2026-04-16"}))).toBe("2026-04-16-daily-summary.md");
	});
	it("falls back to created_at date when summary_date is missing", () => {
		const s = makeSummary({summary_date: "", created_at: "2026-04-15T22:00:00Z"});
		expect(summaryFilenameFor(s)).toBe("2026-04-15-daily-summary.md");
	});
});

describe("renderFactMarkdown", () => {
	it("emits fact-specific frontmatter (family, subject, confidence)", () => {
		const out = renderFactMarkdown(makeFact());
		expect(out).toContain("peppermint_id: aaaaaaaa-1111-2222-3333-444444444444");
		expect(out).toContain("type: fact");
		expect(out).toContain("fact_family: preference");
		expect(out).toContain("fact_subject: current_user");
		expect(out).toContain("importance: 0.7");
		expect(out).toContain("confidence: 0.95");
		expect(out).toContain("tags: [tooling]");
		expect(out).toContain("Prefers pnpm over npm");
	});
});

describe("renderSummaryMarkdown", () => {
	it("emits summary-specific frontmatter (date, episode count)", () => {
		const out = renderSummaryMarkdown(makeSummary());
		expect(out).toContain("peppermint_id: bbbbbbbb-1111-2222-3333-444444444444");
		expect(out).toContain("type: summary");
		expect(out).toContain("summary_date: 2026-04-16");
		expect(out).toContain("episode_count: 23");
		expect(out).toContain("importance: 0.6");
		expect(out).toContain("Worked on the Obsidian plugin");
	});
});

describe("resolveWikilinks", () => {
	const idToPath = {
		"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee": "Peppermint/Facts/2026-04-10-pricing.md",
	};

	it("rewrites known UUIDs into wikilinks", () => {
		const out = resolveWikilinks("see aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee for context", idToPath, "");
		expect(out).toBe("see [[2026-04-10-pricing]] for context");
	});
	it("leaves unknown UUIDs alone", () => {
		const body = "see 99999999-0000-1111-2222-333333333333";
		expect(resolveWikilinks(body, idToPath, "")).toBe(body);
	});
	it("does not self-link", () => {
		const self = "Peppermint/Facts/2026-04-10-pricing.md";
		const body = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee references itself";
		const out = resolveWikilinks(body, idToPath, self);
		expect(out).toBe(body);
	});
});
