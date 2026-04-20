import {App, Editor, EditorPosition, EditorSuggest, EditorSuggestContext, EditorSuggestTriggerInfo, TFile} from "obsidian";
import {TRIGGER_REGEX, TwinSuggestItem, buildSuggestions, extractParagraphContext} from "./suggest-logic";

export {buildSuggestions, extractParagraphContext} from "./suggest-logic";
export type {TwinSuggestItem} from "./suggest-logic";

export interface SelfTwinSuggestDeps {
	getDisplayName: () => string;
	isEnabled: () => boolean;
	onSelect: (ctx: {
		editor: Editor;
		file: TFile | null;
		triggerStart: EditorPosition;
		triggerEnd: EditorPosition;
		context: string;
		displayName: string;
	}) => void | Promise<void>;
}

export class SelfTwinSuggest extends EditorSuggest<TwinSuggestItem> {
	constructor(app: App, private deps: SelfTwinSuggestDeps) {
		super(app);
		// Register Tab as an alternate select key. Obsidian's default is Enter,
		// but some setups don't fire it reliably when only one suggestion is
		// offered. Since our suggestion is always exactly the configured self
		// name, Tab synthesizes that item directly — no chooser introspection.
		this.scope.register([], "Tab", (evt: KeyboardEvent) => {
			if (!this.context) return true;
			const name = this.deps.getDisplayName();
			if (!name.trim()) return true;
			this.selectSuggestion({name}, evt);
			evt.preventDefault();
			return false;
		});
	}

	onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		if (!this.deps.isEnabled()) return null;
		const line = editor.getLine(cursor.line);
		const before = line.slice(0, cursor.ch);
		const match = TRIGGER_REGEX.exec(before);
		if (!match) return null;
		const prefix = match[1] ?? "";
		const at = match.index + prefix.length; // position of the "@"
		const query = match[2] ?? "";
		if (buildSuggestions(this.deps.getDisplayName(), query).length === 0) return null;
		return {
			start: {line: cursor.line, ch: at},
			end: cursor,
			query,
		};
	}

	getSuggestions(context: EditorSuggestContext): TwinSuggestItem[] {
		return buildSuggestions(this.deps.getDisplayName(), context.query);
	}

	renderSuggestion(item: TwinSuggestItem, el: HTMLElement): void {
		const container = el.createDiv({cls: "peppermint-suggestion"});
		container.createEl("div", {text: `@${item.name}`, cls: "peppermint-suggestion-name"});
		container.createEl("div", {text: "Ask your twin", cls: "peppermint-suggestion-hint"});
	}

	selectSuggestion(item: TwinSuggestItem, _evt: MouseEvent | KeyboardEvent): void {
		const ctx = this.context;
		if (!ctx) return;
		const {editor, file, start, end} = ctx;

		// Snapshot context BEFORE any edits, excluding the @<query> span so
		// the question we send to the twin isn't literally "@abd what do you
		// think".
		const fullText = editor.getValue();
		const cursorOffset = editor.posToOffset(end);
		const triggerStartOffset = editor.posToOffset(start);
		const triggerEndOffset = editor.posToOffset(end);

		const contextString = extractParagraphContext(
			fullText,
			cursorOffset,
			triggerStartOffset,
			triggerEndOffset,
		);

		// Expand the partial @<query> to the full @<DisplayName> — proper
		// autocomplete behavior. The callout lands below the current line.
		const fullMention = `@${item.name}`;
		editor.replaceRange(fullMention, start, end);
		const newEnd: EditorPosition = {line: start.line, ch: start.ch + fullMention.length};

		this.close();

		void this.deps.onSelect({
			editor,
			file,
			triggerStart: start,
			triggerEnd: newEnd,
			context: contextString,
			displayName: this.deps.getDisplayName(),
		});
	}
}
