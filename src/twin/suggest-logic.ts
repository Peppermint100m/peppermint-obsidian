// Pure logic for the @-self autocomplete. Kept free of Obsidian imports so
// tests can run in node/vitest without a mocked Obsidian module. The
// EditorSuggest subclass in autocomplete.ts wraps these and adds the
// editor-facing surface.

export interface TwinSuggestItem {
	name: string;
}

const MAX_CONTEXT_CHARS = 1000;

// The consent principle — built into the structure, not enforced at runtime.
// `buildSuggestions` accepts ONLY the configured self display name and a user
// query. It does not take a list, does not call an API, cannot return anyone
// else. Exported pure so tests can assert it never widens.
export function buildSuggestions(displayName: string, query: string): TwinSuggestItem[] {
	const name = (displayName ?? "").trim();
	if (!name) return [];
	const q = (query ?? "").trim().toLowerCase();
	if (q.length > 0 && !name.toLowerCase().startsWith(q)) return [];
	return [{name}];
}

// Given full-editor text plus the span where `@query` sits, grab the
// surrounding paragraph as context for the twin, excluding the @-trigger
// itself. Capped at MAX_CONTEXT_CHARS so we never ship the whole vault to
// the LLM.
export function extractParagraphContext(
	fullText: string,
	cursorOffset: number,
	triggerStart: number,
	triggerEnd: number,
): string {
	let start = Math.max(0, cursorOffset);
	let end = Math.min(fullText.length, cursorOffset);

	while (start > 0 && fullText.slice(Math.max(0, start - 2), start) !== "\n\n") start--;
	while (end < fullText.length && fullText.slice(end, end + 2) !== "\n\n") end++;

	const paragraph = fullText.slice(start, end);
	const triggerOffsetInParagraph = Math.max(0, triggerStart - start);
	const triggerEndOffsetInParagraph = Math.max(0, triggerEnd - start);
	const before = paragraph.slice(0, triggerOffsetInParagraph);
	const after = paragraph.slice(triggerEndOffsetInParagraph);
	const cleaned = (before + after).trim();
	if (cleaned.length <= MAX_CONTEXT_CHARS) return cleaned;
	return cleaned.slice(cleaned.length - MAX_CONTEXT_CHARS);
}

export const TRIGGER_REGEX = /(^|\s)@([A-Za-z0-9_.-]*)$/;
