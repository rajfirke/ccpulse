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

export function formatDuration(ms: number): string {
  if (ms < 0) ms = 0;
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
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

export const STATE_COLOR: Record<SessionState, string> = {
  busy: "var(--green)",
  idle: "var(--yellow)",
  "needs-input": "var(--magenta)",
  ended: "var(--dim)",
  unknown: "var(--dim)",
};

export const STATE_LABEL: Record<SessionState, string> = {
  busy: "busy",
  idle: "idle",
  "needs-input": "needs input",
  ended: "ended",
  unknown: "unknown",
};

export function shortPath(p: string | null): string {
  if (!p) return "—";
  return p.replace(/^\/Users\/[^/]+/, "~");
}