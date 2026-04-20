import {Plugin, setIcon} from "obsidian";
import {formatLastAt, summarize, SyncPhaseState, SyncStatus} from "./sync-status";

export class PeppermintStatusBar {
	private el: HTMLElement;

	constructor(plugin: Plugin, onClick: () => void) {
		this.el = plugin.addStatusBarItem();
		this.el.addClass("peppermint-status-bar");
		this.el.onclick = onClick;
	}

	render(status: SyncStatus): void {
		const summary = summarize(status);
		this.el.setAttribute("data-state", summary.state);
		const tooltip = tooltipFor(summary, status);
		// Native title + aria-label so the tooltip works across themes and
		// Obsidian versions (some only surface one or the other).
		this.el.setAttribute("title", tooltip);
		this.el.setAttribute("aria-label", tooltip);
		this.el.empty();

		const icon = this.el.createSpan({cls: "peppermint-status-icon"});
		setIcon(icon, iconForState(summary.state));

		const label = this.el.createSpan({cls: "peppermint-status-label"});
		label.setText(labelFor(summary.state, summary.lastAt, status));
	}
}

function iconForState(state: SyncPhaseState): string {
	switch (state) {
		case "syncing": return "refresh-cw";
		case "offline": return "wifi-off";
		case "rate-limited": return "hourglass";
		case "error": return "alert-triangle";
		case "ok": return "check";
		case "idle":
		default: return "leaf";
	}
}

function labelFor(state: SyncPhaseState, lastAt: Date | null, status: SyncStatus): string {
	switch (state) {
		case "syncing": return syncingLabel(status);
		case "offline": return "Peppermint: offline";
		case "rate-limited": return "Peppermint: rate-limited";
		case "error": return "Peppermint: sync error";
		case "ok":
		case "idle":
		default: return `Peppermint · ${formatLastAt(lastAt)}`;
	}
}

// When multiple phases are active, prefer the user-triggered ones —
// "asking twin" over "syncing vault" since the twin is explicit + blocking,
// whereas pull/push run on a timer.
function syncingLabel(status: SyncStatus): string {
	if (status.twin.state === "syncing") return "Peppermint: asking twin…";
	if (status.pull.state === "syncing") return "Peppermint: syncing vault…";
	if (status.push.state === "syncing") return "Peppermint: pulling memories…";
	return "Peppermint: syncing…";
}

function tooltipFor(summary: {state: SyncPhaseState; message: string | null}, status: SyncStatus): string {
	const parts: string[] = [];
	parts.push(`Pull (vault → Peppermint): ${describe(status.pull)}`);
	parts.push(`Push (Peppermint → vault): ${describe(status.push)}`);
	parts.push(`Twin: ${describe(status.twin)}`);
	if (summary.message) parts.push(`— ${summary.message}`);
	parts.push("Click to open Peppermint settings.");
	return parts.join("\n");
}

function describe(phase: {state: SyncPhaseState; lastAt: Date | null; message?: string | null}): string {
	if (phase.state === "idle") {
		return phase.lastAt ? `idle (${formatLastAt(phase.lastAt)})` : "not yet run";
	}
	if (phase.state === "syncing") return "in progress…";
	if (phase.state === "ok") return `ok (${formatLastAt(phase.lastAt)})`;
	if (phase.state === "offline") return "offline — retrying";
	if (phase.state === "rate-limited") return "rate-limited — backing off";
	return `error${phase.message ? ` — ${phase.message}` : ""}`;
}
