export type WriteDecision =
	| {kind: "create"; content: string}
	| {kind: "overwrite"; content: string}
	| {kind: "append"; content: string};

export interface ExistingFile {
	content: string;
	hash: string;
}

// Pure conflict resolution. Callers compute the hash of the on-disk file and
// look up what we believe we last wrote. Kept free of Obsidian/IO so tests
// exercise only the decision.
//
// Rules:
//   - No existing file → "create" with the new content.
//   - Existing file, hash matches the last-written hash → "overwrite".
//     We put the file back into the canonical shape — tracked user edits
//     are handled via the append path below.
//   - Existing file, hash diverges → user hand-edited. "append" preserves
//     their edits verbatim and adds the Peppermint update below a `---`
//     divider. This is the Readwise pattern: never stomp user writes.
export function decideWrite(
	existing: ExistingFile | null,
	lastWrittenHash: string | null,
	newContent: string,
	now: Date = new Date(),
): WriteDecision {
	if (!existing) {
		return {kind: "create", content: newContent};
	}
	if (lastWrittenHash && existing.hash === lastWrittenHash) {
		return {kind: "overwrite", content: newContent};
	}
	return {
		kind: "append",
		content: appendBelowDivider(existing.content, newContent, now),
	};
}

export function appendBelowDivider(existing: string, incoming: string, when: Date): string {
	const trimmed = existing.trimEnd();
	const stamp = formatTimestamp(when);
	return `${trimmed}\n\n---\n*Peppermint update (${stamp}):*\n\n${incoming.trimStart()}`;
}

function formatTimestamp(d: Date): string {
	return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
