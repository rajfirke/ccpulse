import { shellQuote } from "./shell.js";

/** Marker embedded in every hook command we write, so we only touch our own entries. */
export const HOOK_MARKER = "ccpulse-hook";
export const HOOK_EVENTS = ["Notification", "Stop", "SessionStart", "SessionEnd"] as const;

export type Settings = Record<string, unknown>;

interface HookGroup {
  matcher?: string;
  hooks?: { type?: string; command?: string }[];
}

/**
 * Command Claude Code runs for a hook event. Absolute paths: no PATH dependency.
 * "|| true" guarantees a zero exit, so a moved repo or upgraded Node can never
 * surface a hook error inside a Claude Code session. It only stops recording.
 */
export function hookCommand(nodeBin: string, cliScript: string, event: string): string {
  return `${shellQuote(nodeBin)} ${shellQuote(cliScript)} hook ${event} || true # ${HOOK_MARKER}`;
}

function hooksObject(settings: Settings): Record<string, unknown> {
  const h = settings.hooks;
  return h && typeof h === "object" && !Array.isArray(h) ? { ...(h as Record<string, unknown>) } : {};
}

function isOurs(group: HookGroup): boolean {
  return (
    Array.isArray(group.hooks) &&
    group.hooks.some((h) => typeof h?.command === "string" && h.command.includes(HOOK_MARKER))
  );
}

/** Add (or refresh) ccpulse hook groups. Idempotent; leaves the user's own hooks alone. */
export function installHooks(
  settings: Settings,
  nodeBin: string,
  cliScript: string,
): { settings: Settings; added: string[] } {
  const hooks = hooksObject(settings);
  for (const ev of HOOK_EVENTS) {
    const existing = Array.isArray(hooks[ev]) ? (hooks[ev] as HookGroup[]) : [];
    const kept = existing.filter((g) => !isOurs(g));
    kept.push({ hooks: [{ type: "command", command: hookCommand(nodeBin, cliScript, ev) }] });
    hooks[ev] = kept;
  }
  return { settings: { ...settings, hooks }, added: [...HOOK_EVENTS] };
}

/** Remove only ccpulse hook groups; drops empty event keys and an empty hooks object. */
export function uninstallHooks(settings: Settings): { settings: Settings; removed: number } {
  const hooks = hooksObject(settings);
  const out: Record<string, unknown> = {};
  let removed = 0;
  for (const [ev, value] of Object.entries(hooks)) {
    if (!Array.isArray(value)) {
      out[ev] = value;
      continue;
    }
    const groups = value as HookGroup[];
    const kept = groups.filter((g) => !isOurs(g));
    removed += groups.length - kept.length;
    if (kept.length) out[ev] = kept;
  }
  const next: Settings = { ...settings };
  if (Object.keys(out).length) next.hooks = out;
  else delete next.hooks;
  return { settings: next, removed };
}
