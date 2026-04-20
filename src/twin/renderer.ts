import {Editor, EditorPosition} from "obsidian";

export {classifyReply, formatCallout, formatDeclineCallout} from "./renderer-pure";
export type {TwinReply} from "./renderer-pure";

export function insertCalloutBelow(editor: Editor, after: EditorPosition, callout: string): void {
	// Always land the callout as its own block below the current line, with a
	// blank line separator. Non-destructive: we insert at line-end so nothing
	// the user typed (including the @mention) is modified.
	const line = editor.getLine(after.line);
	const lineEnd: EditorPosition = {line: after.line, ch: line.length};
	const insert = `\n\n${callout}`;
	editor.replaceRange(insert, lineEnd);
	const newlineCount = (insert.match(/\n/g) ?? []).length;
	editor.setCursor({line: after.line + newlineCount, ch: 0});
}
