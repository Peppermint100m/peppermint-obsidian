import {describe, expect, it} from "vitest";
import {appendBelowDivider, decideWrite} from "../src/sync/conflict";

const FIXED_NOW = new Date("2026-04-17T12:00:00Z");

describe("decideWrite", () => {
	it("creates when file does not exist", () => {
		const result = decideWrite(null, null, "hello", FIXED_NOW);
		expect(result.kind).toBe("create");
		expect(result.content).toBe("hello");
	});

	it("overwrites when on-disk hash matches the last-written hash", () => {
		const result = decideWrite(
			{content: "old body", hash: "abc123"},
			"abc123",
			"new body",
			FIXED_NOW,
		);
		expect(result.kind).toBe("overwrite");
		expect(result.content).toBe("new body");
	});

	it("appends below a divider when on-disk hash differs from last-written", () => {
		const result = decideWrite(
			{content: "user's own edits", hash: "userhash"},
			"originalhash",
			"incoming update",
			FIXED_NOW,
		);
		expect(result.kind).toBe("append");
		expect(result.content).toContain("user's own edits");
		expect(result.content).toContain("---");
		expect(result.content).toContain("incoming update");
		expect(result.content).toContain("2026-04-17T12:00:00Z");
	});

	it("appends when the file exists but we have no lastWrittenHash (post-wipe recovery)", () => {
		const result = decideWrite(
			{content: "existing content", hash: "anyhash"},
			null,
			"new",
			FIXED_NOW,
		);
		expect(result.kind).toBe("append");
		expect(result.content).toContain("existing content");
	});

	it("preserves user edits verbatim — no trimming of internal content", () => {
		const userBody = "# My note\n\nSome prose\n\n- bullet 1\n- bullet 2\n";
		const result = decideWrite(
			{content: userBody, hash: "userhash"},
			"originalhash",
			"update",
			FIXED_NOW,
		);
		expect(result.kind).toBe("append");
		expect(result.content.startsWith("# My note\n\nSome prose\n\n- bullet 1\n- bullet 2")).toBe(true);
	});

	it("append is idempotent-safe across successive diverging updates", () => {
		const r1 = decideWrite(
			{content: "user prose", hash: "hash1"},
			"original",
			"update A",
			FIXED_NOW,
		);
		expect(r1.kind).toBe("append");
		const r2 = decideWrite(
			{content: r1.content, hash: "hash2"},
			"original",
			"update B",
			FIXED_NOW,
		);
		expect(r2.kind).toBe("append");
		expect(r2.content).toContain("update A");
		expect(r2.content).toContain("update B");
		const firstDividerIdx = r2.content.indexOf("\n---\n");
		const secondDividerIdx = r2.content.indexOf("\n---\n", firstDividerIdx + 1);
		expect(secondDividerIdx).toBeGreaterThan(firstDividerIdx);
	});
});

describe("appendBelowDivider", () => {
	it("strips trailing newlines before joining", () => {
		const result = appendBelowDivider("existing\n\n\n", "incoming", FIXED_NOW);
		expect(result.startsWith("existing\n\n---\n")).toBe(true);
	});

	it("embeds an ISO timestamp without milliseconds for readability", () => {
		const result = appendBelowDivider("existing", "incoming", FIXED_NOW);
		expect(result).toMatch(/\*Peppermint update \(2026-04-17T12:00:00Z\):\*/);
	});
});
