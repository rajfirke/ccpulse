import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";

/** Root of Claude Code's local data. Respects CLAUDE_CONFIG_DIR. */
export function claudeDir(): string {
  const env = process.env.CLAUDE_CONFIG_DIR;
  if (env && env.trim()) return resolve(env.trim());
  return join(homedir(), ".claude");
}

export interface ClaudePaths {
  root: string;
  projects: string; // <root>/projects — per-session JSONL transcripts
  sessions: string; // <root>/sessions — live session registry (pid.json)
  history: string;  // <root>/history.jsonl — global prompt history
  statsCache: string; // <root>/stats-cache.json
  cache: string;    // ccpulse's own cache dir
  config: string;   // ccpulse's own config dir
}

export function claudePaths(): ClaudePaths {
  const root = claudeDir();
  const home = homedir();
  return {
    root,
    projects: join(root, "projects"),
    sessions: join(root, "sessions"),
    history: join(root, "history.jsonl"),
    statsCache: join(root, "stats-cache.json"),
    cache: join(process.env.XDG_CACHE_HOME || join(home, ".cache"), "ccpulse"),
    config: join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "ccpulse"),
  };
}

/** Spool file for hook events (written by `ccpulse hook`). */
export function hookEventsPath(): string {
  return join(claudePaths().cache, "events.jsonl");
}

/** Index DB per Claude root, so CLAUDE_CONFIG_DIR overrides never share (and clobber) an index. */
export function indexDbPath(): string {
  const h = createHash("sha1").update(claudeDir()).digest("hex").slice(0, 10);
  return join(claudePaths().cache, `index-${h}.db`);
}

/** Decode a ~/.claude/projects dir name back to a path (lossy: dashes). */
export function decodeProjectDir(name: string): string {
  return "/" + name.replace(/^-/, "").replace(/-/g, "/");
}

export function pathExists(p: string): boolean {
  try {
    return existsSync(p);
  } catch {
    return false;
  }
}