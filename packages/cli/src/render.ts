import pc from "picocolors";
import type { SessionState } from "@ccpulse/core";

const ANSI = /\u001b\[[0-9;]*m/g;
export const visibleLen = (s: string): number => s.replace(ANSI, "").length;

export function pad(s: string, width: number, align: "l" | "r" = "l"): string {
  const gap = width - visibleLen(s);
  if (gap <= 0) return s;
  return align === "l" ? s + " ".repeat(gap) : " ".repeat(gap) + s;
}

export function truncate(s: string, max: number): string {
  if (visibleLen(s) <= max) return s;
  return s.slice(0, Math.max(0, max - 1)) + "…";
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return (n / 1000).toFixed(n < 10_000 ? 1 : 0) + "k";
  return (n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1) + "M";
}

export function formatCost(usd: number | null): string {
  if (usd === null) return pc.dim("n/a");
  if (usd < 0.01) return "<$.01";
  if (usd < 100) return "$" + usd.toFixed(2);
  return "$" + Math.round(usd);
}

export function formatDuration(ms: number): string {
  if (ms < 0) ms = 0;
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

export function formatAgo(ts: number | null): string {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

export function stateDot(state: SessionState): string {
  switch (state) {
    case "busy":
      return pc.green("●");
    case "idle":
      return pc.yellow("●");
    case "needs-input":
      return pc.magenta("◆");
    case "ended":
      return pc.dim("○");
    default:
      return pc.dim("?");
  }
}

export function stateLabel(state: SessionState): string {
  switch (state) {
    case "busy":
      return pc.green("busy");
    case "idle":
      return pc.yellow("idle");
    case "needs-input":
      return pc.magenta("needs input");
    case "ended":
      return pc.dim("ended");
    default:
      return pc.dim("unknown");
  }
}

export function shortModel(model: string | null): string {
  if (!model) return "—";
  const m = model.toLowerCase();
  if (m.includes("opus")) return "opus";
  if (m.includes("sonnet")) return "sonnet";
  if (m.includes("haiku")) return "haiku";
  if (m.includes("gpt-5")) return "gpt-5";
  if (m.includes("gpt-4o")) return "gpt-4o";
  if (m.includes("gemini")) return "gemini";
  const parts = model.split("/");
  return truncate(parts[parts.length - 1] ?? model, 16);
}

export function table(
  rows: string[][],
  opts: { header?: string[]; align?: ("l" | "r")[] } = {},
): string {
  const { header, align = [] } = opts;
  const all = header ? [header, ...rows] : rows;
  if (!all.length) return "";
  const cols = Math.max(...all.map((r) => r.length));
  const widths: number[] = [];
  for (let c = 0; c < cols; c++) {
    widths.push(Math.max(...all.map((r) => visibleLen(r[c] ?? ""))));
  }
  const line = (r: string[], isHeader: boolean): string =>
    r
      .map((cell, c) => {
        const a = align[c] ?? "l";
        const padded = pad(cell ?? "", widths[c] ?? 0, a);
        return isHeader ? pc.dim(padded) : padded;
      })
      .join("  ")
      .trimEnd();
  const out: string[] = [];
  if (header) {
    out.push(line(header, true));
    out.push(pc.dim(widths.map((w) => "─".repeat(w)).join("  ")));
  }
  for (const r of rows) out.push(line(r, false));
  return out.join("\n");
}

export function title(s: string): string {
  return pc.bold(pc.cyan(s));
}

export function dim(s: string): string {
  return pc.dim(s);
}