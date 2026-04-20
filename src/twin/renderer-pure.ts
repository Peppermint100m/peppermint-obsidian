// Pure formatting helpers for the @-self twin reply. Kept free of Obsidian
// imports so tests run in vitest without a mocked module. Editor-facing
// helpers live in renderer.ts.

export interface TwinReply {
	response: string;
	sourceCount: number;
	confidence?: number | null;
	latestMemoryAt?: string | null;
}

export function formatCallout(reply: TwinReply, now: Date = new Date()): string {
	const body = reply.response.trim();
	if (!body) return formatDeclineCallout("empty");
	const lines = body.split(/\r?\n/);
	const prefixed = lines.map(line => (line.length === 0 ? ">" : `> ${line}`)).join("\n");
	const footer = `>\n> *${buildFooter(reply, now)}*`;
	return `> [!twin] Your twin\n${prefixed}\n${footer}\n`;
}

export function formatDeclineCallout(reason: "decline" | "fallback" | "empty"): string {
	const message =
		reason === "fallback"
			? "Your twin is having trouble right now. Try again in a moment."
			: reason === "empty"
			? "Your twin didn't have enough context to answer that yet."
			: "Your twin declined — not enough context.";
	return `> [!twin] Your twin\n> ${message}\n`;
}

function buildFooter(reply: TwinReply, now: Date): string {
	const parts: string[] = [sourcesLabel(reply.sourceCount)];
	if (typeof reply.confidence === "number" && Number.isFinite(reply.confidence)) {
		parts.push(`confidence ${reply.confidence.toFixed(2)}`);
	}
	if (reply.latestMemoryAt) {
		parts.push(`last ${formatRelativeAgo(reply.latestMemoryAt, now)}`);
	}
	return parts.join(" • ");
}

function sourcesLabel(count: number): string {
	if (count <= 0) return "no memories matched";
	if (count === 1) return "sourced from 1 memory";
	return `sourced from ${count} memories`;
}

export function formatRelativeAgo(iso: string, now: Date = new Date()): string {
	const then = new Date(iso);
	if (Number.isNaN(then.getTime())) return "just now";
	const diffMs = now.getTime() - then.getTime();
	if (diffMs < 0) return "just now";
	const mins = Math.floor(diffMs / 60_000);
	if (mins < 1) return "just now";
	if (mins < 60) return `${mins}m ago`;
	const hours = Math.floor(mins / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	return `${days}d ago`;
}

export function classifyReply(reply: TwinReply): "ok" | "empty" {
	return reply.response.trim().length > 0 ? "ok" : "empty";
}
