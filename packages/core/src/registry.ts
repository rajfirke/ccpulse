import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { claudePaths } from "./paths.js";
import type { LiveSession, RegistryEntry, SessionState } from "./types.js";

export function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function deriveState(entry: RegistryEntry, alive: boolean): SessionState {
  if (!alive) return "ended";
  if (entry.status === "busy") return "busy";
  if (entry.status === "idle") return "idle";
  return "unknown";
}

/** Read ~/.claude/sessions/*.json — the live session registry. */
export function readRegistry(): LiveSession[] {
  const { sessions } = claudePaths();
  let files: string[];
  try {
    files = readdirSync(sessions).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: LiveSession[] = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(readFileSync(join(sessions, f), "utf8")) as Partial<RegistryEntry>;
      const pid = typeof raw.pid === "number" ? raw.pid : Number.parseInt(f, 10);
      if (!raw.sessionId || !raw.cwd || !Number.isFinite(pid)) continue;
      const entry: RegistryEntry = { ...(raw as RegistryEntry), pid };
      const alive = isPidAlive(pid);
      out.push({ ...entry, alive, state: deriveState(entry, alive) });
    } catch {
      // corrupt/partial file — skip
    }
  }
  return out;
}