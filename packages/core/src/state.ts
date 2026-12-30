import { existsSync, readFileSync, statSync } from "node:fs";
import type { Indexer } from "./indexer.js";
import { decodeProjectDir, hookEventsPath } from "./paths.js";
import { readRegistry } from "./registry.js";
import type { LiveSession, SessionSummary } from "./types.js";
import { WorkspaceResolver } from "./workspaces.js";

/** Notification types meaning Claude is blocked on the user. idle_prompt is just "idle". */
export const ATTENTION_TYPES: ReadonlySet<string> = new Set([
  "permission_prompt",
  "elicitation_dialog",
  "elicitation_url_dialog",
  "agent_needs_input",
]);

const ATTENTION_WINDOW_MS = 12 * 3_600_000;

/** Latest attention-needing notification per session id, from the hook spool. */
export function readAttentionEvents(
  path: string = hookEventsPath(),
  now: number = Date.now(),
): Map<string, number> {
  const out = new Map<string, number>();
  if (!existsSync(path)) return out;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    if (!line) continue;
    let ev: { ts?: unknown; event?: unknown; payload?: { session_id?: unknown; notification_type?: unknown } };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.event !== "Notification") continue;
    const sid = ev.payload?.session_id;
    const kind = ev.payload?.notification_type;
    if (typeof sid !== "string" || typeof kind !== "string" || !ATTENTION_TYPES.has(kind)) continue;
    const ts = typeof ev.ts === "number" ? ev.ts : 0;
    if (now - ts > ATTENTION_WINDOW_MS) continue;
    if ((out.get(sid) ?? 0) < ts) out.set(sid, ts);
  }
  return out;
}

/**
 * A live session is waiting on the user when a blocking prompt fired and the
 * transcript has not been written since. Writing to the transcript (the user
 * answered, or the tool ran) clears it without any extra signal.
 */
export function applyAttention(
  live: LiveSession[],
  notes: Map<string, number>,
  lastWriteMs: (sessionId: string) => number | undefined,
): LiveSession[] {
  return live.map((l) => {
    if (!l.alive) return l;
    const noteTs = notes.get(l.sessionId);
    if (noteTs === undefined) return l;
    const written = lastWriteMs(l.sessionId);
    if (written !== undefined && written >= noteTs) return l;
    return { ...l, state: "needs-input" as const };
  });
}

/** Transcript mtime for an indexed session, read from disk (not the possibly-stale index). */
export function makeLastWrite(indexer: Indexer): (id: string) => number | undefined {
  return (id) => {
    const p = indexer.filePathFor(id);
    if (!p) return undefined;
    try {
      return statSync(p).mtimeMs;
    } catch {
      return undefined;
    }
  };
}

/** Live registry + attention overlay. The single source for "what is running and what needs me". */
export function readLiveSessions(
  lastWriteMs: (id: string) => number | undefined = () => undefined,
): LiveSession[] {
  return applyAttention(readRegistry(), readAttentionEvents(), lastWriteMs);
}

/** Merge indexed sessions with the live registry into display summaries. */
export function buildSummaries(indexer: Indexer, resolver: WorkspaceResolver): SessionSummary[] {
  const live = readLiveSessions(makeLastWrite(indexer));
  const liveBySessionId = new Map<string, LiveSession>();
  for (const l of live) liveBySessionId.set(l.sessionId, l);

  const summaries: SessionSummary[] = [];
  const seen = new Set<string>();

  for (const session of indexer.listSessions()) {
    const liveEntry = liveBySessionId.get(session.id) ?? null;
    const cwd =
      session.cwd ?? liveEntry?.cwd ?? (session.projectDir ? decodeProjectDir(session.projectDir) : null);
    const workspace = resolver.resolve(cwd ?? "/");
    const state = liveEntry ? liveEntry.state : "ended";
    summaries.push({ ...session, cwd, workspace, live: liveEntry, state });
    seen.add(session.id);
  }

  // Live sessions whose transcript hasn't been indexed yet (just started).
  for (const l of live) {
    if (seen.has(l.sessionId)) continue;
    summaries.push({
      id: l.sessionId,
      filePath: "",
      projectDir: "",
      cwd: l.cwd,
      gitBranch: null,
      title: l.name ?? null,
      firstPrompt: null,
      model: null,
      provider: null,
      version: l.version ?? null,
      turnCount: 0,
      assistantTurns: 0,
      toolCalls: 0,
      usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, thinking: 0 },
      toolHistogram: {},
      firstTs: l.startedAt ?? null,
      lastTs: l.updatedAt ?? null,
      lastStopReason: null,
      mtimeMs: 0,
      sizeBytes: 0,
      agentCount: 0,
      models: [],
      costUsd: null,
      workspace: resolver.resolve(l.cwd),
      live: l,
      state: l.state,
    });
  }

  return summaries;
}
