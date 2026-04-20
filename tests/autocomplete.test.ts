import {describe, expect, it} from "vitest";
import {buildSuggestions, extractParagraphContext} from "../src/twin/suggest-logic";
// renderer.ts only imports Obsidian types (not the module) for its editor
// signature, so we import only the pure helpers here.
import {classifyReply, formatCallout, formatDeclineCallout, formatRelativeAgo} from "../src/twin/renderer-pure";

// These tests exist primarily to lock the consent principle into the code.
// `buildSuggestions` is the only source of @ suggestions the editor sees.
// If any future change lets it return more than the caller's own name,
// these assertions should fail and block the PR.
describe("buildSuggestions — consent principle", () => {
	it("returns at most ONE item — never a list of teammates", () => {
		const items = buildSuggestions("Abdullah", "");
		expect(items).toHaveLength(1);
		expect(items[0]?.name).toBe("Abdullah");
	});

	it("returns the caller's OWN name — no other identity is representable", () => {
		// Simulate a malicious-imagined caller: even if we somehow passed the
		// wrong name in, there's no path that returns a different one.
		const items = buildSuggestions("Abdullah", "li");
		expect(items.every(i => i.name === "Abdullah")).toBe(true);
	});

	it("returns zero items when display name is empty (fail closed)", () => {
		expect(buildSuggestions("", "")).toHaveLength(0);
		expect(buildSuggestions("   ", "any")).toHaveLength(0);
	});

	it("filters by prefix case-insensitively", () => {
		expect(buildSuggestions("Abdullah", "ab")).toHaveLength(1);
		expect(buildSuggestions("Abdullah", "AB")).toHaveLength(1);
		expect(buildSuggestions("Abdullah", "xyz")).toHaveLength(0);
	});

	it("empty query still returns the single self-match (type @ with nothing after)", () => {
		expect(buildSuggestions("Jordan", "")).toEqual([{name: "Jordan"}]);
	});

	it("trims whitespace in display name so settings padding can't accidentally widen the surface", () => {
		expect(buildSuggestions("  Alex  ", "al")).toEqual([{name: "Alex"}]);
	});

	it("never consults any external input — the signature admits only (displayName, query)", () => {
		// Structural: if signature ever changed to accept a list or callback,
		// this test file would need to change. That's the point.
		expect(buildSuggestions.length).toBe(2);
	});
});

describe("extractParagraphContext", () => {
	it("grabs surrounding paragraph, excluding the @trigger span", () => {
		const full = "intro paragraph.\n\nThis is the current paragraph with @me inside.\n\ntail.";
		const cursor = full.indexOf("@me") + 3;
		const triggerStart = full.indexOf("@me");
		const triggerEnd = triggerStart + 3;
		const ctx = extractParagraphContext(full, cursor, triggerStart, triggerEnd);
		expect(ctx).toContain("current paragraph");
		expect(ctx).not.toContain("@me");
		expect(ctx).not.toContain("intro paragraph");
		expect(ctx).not.toContain("tail");
	});

	it("caps at 1000 chars by keeping the trailing window (where the user is typing)", () => {
		const long = "x".repeat(2000) + " @me";
		const triggerStart = long.length - 3;
		const triggerEnd = long.length;
		const ctx = extractParagraphContext(long, triggerEnd, triggerStart, triggerEnd);
		expect(ctx.length).toBe(1000);
	});
});

describe("formatCallout", () => {
	it("renders each line with >-prefix so Obsidian parses it as one callout", () => {
		const out = formatCallout({response: "line 1\nline 2", sourceCount: 3});
		expect(out.startsWith("> [!twin] Your twin\n")).toBe(true);
		expect(out).toContain("> line 1");
		expect(out).toContain("> line 2");
	});

	it("appends a sources footer reflecting source_count", () => {
		const out = formatCallout({response: "body", sourceCount: 3});
		expect(out).toContain("sourced from 3 memories");
	});

	it("singularizes the footer when source_count is 1", () => {
		const out = formatCallout({response: "body", sourceCount: 1});
		expect(out).toContain("sourced from 1 memory");
	});

	it("uses a 'no memories' footer when source_count is 0", () => {
		const out = formatCallout({response: "body", sourceCount: 0});
		expect(out).toContain("no memories matched");
	});

	it("falls back to the empty-decline callout when response is blank", () => {
		const out = formatCallout({response: "   ", sourceCount: 5});
		expect(out).toContain("didn't have enough context");
	});

	it("renders confidence segment when provided", () => {
		const out = formatCallout({response: "body", sourceCount: 3, confidence: 0.72});
		expect(out).toContain("confidence 0.72");
	});

	it("renders 'last X ago' segment when latestMemoryAt is provided", () => {
		const now = new Date("2026-04-19T18:00:00Z");
		const out = formatCallout(
			{response: "body", sourceCount: 3, latestMemoryAt: "2026-04-19T16:00:00Z"},
			now,
		);
		expect(out).toContain("last 2h ago");
	});

	it("composes all three segments separated by bullets", () => {
		const now = new Date("2026-04-19T18:00:00Z");
		const out = formatCallout(
			{
				response: "body",
				sourceCount: 3,
				confidence: 0.72,
				latestMemoryAt: "2026-04-19T16:00:00Z",
			},
			now,
		);
		expect(out).toContain("sourced from 3 memories • confidence 0.72 • last 2h ago");
	});

	it("drops confidence segment when null/undefined", () => {
		const out = formatCallout({response: "body", sourceCount: 2, confidence: null});
		expect(out).not.toContain("confidence");
	});

	it("drops latest-memory segment when null/undefined", () => {
		const out = formatCallout({response: "body", sourceCount: 2, latestMemoryAt: null});
		expect(out).not.toContain("last ");
	});
});

describe("formatRelativeAgo", () => {
	const now = new Date("2026-04-19T18:00:00Z");
	it("returns 'just now' for under a minute", () => {
		expect(formatRelativeAgo("2026-04-19T17:59:30Z", now)).toBe("just now");
	});
	it("formats minutes", () => {
		expect(formatRelativeAgo("2026-04-19T17:30:00Z", now)).toBe("30m ago");
	});
	it("formats hours", () => {
		expect(formatRelativeAgo("2026-04-19T15:00:00Z", now)).toBe("3h ago");
	});
	it("formats days", () => {
		expect(formatRelativeAgo("2026-04-17T18:00:00Z", now)).toBe("2d ago");
	});
	it("handles malformed dates gracefully", () => {
		expect(formatRelativeAgo("not-a-date", now)).toBe("just now");
	});
	it("handles future timestamps gracefully", () => {
		expect(formatRelativeAgo("2026-04-20T18:00:00Z", now)).toBe("just now");
	});
});

describe("classifyReply", () => {
	it("detects empty responses", () => {
		expect(classifyReply({response: "", sourceCount: 0})).toBe("empty");
		expect(classifyReply({response: "   ", sourceCount: 10})).toBe("empty");
	});
	it("passes non-empty replies as ok regardless of source_count", () => {
		expect(classifyReply({response: "yes", sourceCount: 0})).toBe("ok");
		expect(classifyReply({response: "here's what I know", sourceCount: 5})).toBe("ok");
	});
});

describe("formatDeclineCallout", () => {
	it("produces a callout for each decline variant", () => {
		expect(formatDeclineCallout("empty")).toContain("> [!twin]");
		expect(formatDeclineCallout("fallback")).toContain("having trouble");
		expect(formatDeclineCallout("decline")).toContain("not enough context");
	});
});
