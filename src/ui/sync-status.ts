export type SyncPhase = "pull" | "push" | "twin";
export type SyncPhaseState = "idle" | "syncing" | "ok" | "error" | "offline" | "rate-limited";

export interface PhaseStatus {
	state: SyncPhaseState;
	lastAt: Date | null;
	message?: string | null;
}

export interface SyncStatus {
	pull: PhaseStatus;
	push: PhaseStatus;
	twin: PhaseStatus;
}

export type StatusReporter = (phase: SyncPhase, update: Partial<PhaseStatus>) => void;

export function emptyStatus(): SyncStatus {
	return {
		pull: {state: "idle", lastAt: null},
		push: {state: "idle", lastAt: null},
		twin: {state: "idle", lastAt: null},
	};
}

// Collapse three phase states into a single headline for the status bar.
// Priority: any error/offline/rate-limit takes precedence over syncing, then idle.
export function summarize(status: SyncStatus): {state: SyncPhaseState; message: string | null; lastAt: Date | null} {
	const phases = [status.pull, status.push, status.twin];
	const precedence: SyncPhaseState[] = ["offline", "rate-limited", "error", "syncing", "ok", "idle"];
	for (const target of precedence) {
		const match = phases.find(p => p.state === target);
		if (match) {
			return {
				state: target,
				message: match.message ?? null,
				lastAt: latestTimestamp(phases),
			};
		}
	}
	return {state: "idle", message: null, lastAt: null};
}

function latestTimestamp(phases: PhaseStatus[]): Date | null {
	let latest: Date | null = null;
	for (const p of phases) {
		if (p.lastAt && (!latest || p.lastAt > latest)) latest = p.lastAt;
	}
	return latest;
}

export function formatLastAt(d: Date | null, now = new Date()): string {
	if (!d) return "never synced";
	const diffMs = now.getTime() - d.getTime();
	const minutes = Math.floor(diffMs / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	return `${days}d ago`;
}
