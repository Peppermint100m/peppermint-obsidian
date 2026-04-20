import {Notice} from "obsidian";
import {PluginSettings} from "../settings";

const INSTALL_MIN_DAYS = 7;
const IDLE_MIN_DAYS = 3;

export interface NudgeDeps {
	getSettings: () => PluginSettings;
	saveSettings: () => Promise<void>;
}

// Tracks "has the user actually been writing in this vault?" and, if not,
// shows a one-time nudge after a week of non-use so the plugin doesn't just
// silently do nothing forever.
export class NudgeService {
	constructor(private deps: NudgeDeps) {}

	async recordUserWrite(): Promise<void> {
		const settings = this.deps.getSettings();
		settings.lastUserWriteAt = new Date().toISOString();
		await this.deps.saveSettings();
	}

	check(): void {
		const settings = this.deps.getSettings();
		if (settings.nudgeShownAt) return;
		if (!settings.installedAt) return;

		const now = new Date();
		const daysInstalled = daysBetween(settings.installedAt, now);
		if (daysInstalled < INSTALL_MIN_DAYS) return;

		const lastWrite = settings.lastUserWriteAt ?? settings.installedAt;
		const daysIdle = daysBetween(lastWrite, now);
		if (daysIdle < IDLE_MIN_DAYS) return;

		new Notice(
			"Peppermint: you haven't written in this vault in a few days. " +
			"Try starting a note with @yourname — your twin can help you draft from your own memory.",
			10_000,
		);
		settings.nudgeShownAt = now.toISOString();
		void this.deps.saveSettings();
	}
}

function daysBetween(fromIso: string, to: Date): number {
	const from = new Date(fromIso);
	const diffMs = to.getTime() - from.getTime();
	return diffMs / (1000 * 60 * 60 * 24);
}
