import type { SessionState } from "./api";

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return (n / 1000).toFixed(n < 10_000 ? 1 : 0) + "k";
  return (n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1) + "M";
}

export function formatCost(usd: number | null): string {
  if (usd === null) return "n/a";
  if (usd < 0.01) return "<$0.01";
  if (usd < 100) return "$" + usd.toFixed(2);
  return "$" + Math.round(usd);
}

export function formatAgo(ts: number | null): string {
  if (!ts) return "—";
  const m = Math.floor((Date.now() - ts) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

/** Long spans: "2h 5m", "3d 4h". */
export function formatDuration(ms: number): string {
  if (ms < 0) ms = 0;
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Agent-sized durations: "45s", "3m 10s". */
export function formatSeconds(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  if (m < 60) return `${m}m ${total % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function formatClock(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function shortModel(model: string | null): string {
  if (!model) return "—";
  const m = model.toLowerCase();
  if (m.includes("opus")) return "opus";
  if (m.includes("sonnet")) return "sonnet";
  if (m.includes("haiku")) return "haiku";
  const parts = model.split("/");
  const last = parts[parts.length - 1] ?? model;
  return last.length > 18 ? last.slice(0, 17) + "…" : last;
}

export function sessionTitle(s: {
  live?: { name?: string } | null;
  title: string | null;
  firstPrompt: string | null;
  id: string;
}): string {
  return s.live?.name || s.title || s.firstPrompt || s.id.slice(0, 8);
}

export function totalTokens(u: {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}): number {
  return u.input + u.output + u.cacheWrite + u.cacheRead;
}

export function shortPath(p: string | null): string {
  if (!p) return "—";
  return p.replace(/^\/Users\/[^/]+/, "~");
}

/** Status is reserved for state. Glyph + label always accompany the color. */
export const STATE_LABEL: Record<SessionState, string> = {
  busy: "Busy",
  idle: "Idle",
  "needs-input": "Needs input",
  ended: "Ended",
  unknown: "Unknown",
};

export const STATE_GLYPH: Record<SessionState, string> = {
  busy: "●",
  idle: "○",
  "needs-input": "◆",
  ended: "–",
  unknown: "?",
};

/** Agent type with a fallback, so untyped agents still get a name. */
export function typeName(agentType: string | null): string {
  return agentType ?? "agent";
}

/** First-seen order of agent types within one session. Colors follow this order. */
export function typeOrder(agents: { agentType: string | null }[]): string[] {
  const seen: string[] = [];
  for (const a of agents) {
    const t = typeName(a.agentType);
    if (!seen.includes(t)) seen.push(t);
  }
  return seen;
}

/** Categorical slots 1-6 in fixed order; anything past six folds into "Other". */
export function categoryVar(type: string, order: string[]): string {
  const idx = order.indexOf(type);
  if (idx < 0 || idx >= 6) return "var(--cat-other)";
  return `var(--cat-${idx + 1})`;
}
