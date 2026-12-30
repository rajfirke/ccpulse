import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { claudePaths, indexDbPath } from "./paths.js";
import { parseSessionFile, type AgentCall, type ParsedSession } from "./jsonl.js";
import { costUsd, mergedPricing, priceFor, type PricingTable } from "./pricing.js";
import { primaryModel, sumCost } from "./models.js";
import type { ModelUsage, Prompt, PromptKind, Session, Subagent, TokenUsage, Turn } from "./types.js";

// SQLite is loaded lazily: importing this module must stay silent and cheap,
// because the hook path imports core but never opens the index.
type SqliteModule = typeof import("node:sqlite");
type Database = InstanceType<SqliteModule["DatabaseSync"]>;

function openDatabase(path: string): Database {
  // getBuiltinModule keeps bundlers from rewriting the "node:sqlite" specifier.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as SqliteModule;
  return new DatabaseSync(path);
}

/** Bump when the parser or schema changes — forces a clean re-index. */
const SCHEMA_VERSION = 6;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  mtime_ms REAL NOT NULL,
  size INTEGER NOT NULL,
  session_id TEXT,
  indexed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  file_path TEXT NOT NULL,
  project_dir TEXT NOT NULL,
  cwd TEXT,
  git_branch TEXT,
  title TEXT,
  first_prompt TEXT,
  model TEXT,
  provider TEXT,
  version TEXT,
  turn_count INTEGER NOT NULL DEFAULT 0,
  assistant_turns INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  agent_count INTEGER NOT NULL DEFAULT 0,
  tok_input INTEGER NOT NULL DEFAULT 0,
  tok_output INTEGER NOT NULL DEFAULT 0,
  tok_cache_write INTEGER NOT NULL DEFAULT 0,
  tok_cache_read INTEGER NOT NULL DEFAULT 0,
  tok_thinking INTEGER NOT NULL DEFAULT 0,
  tool_histogram TEXT NOT NULL DEFAULT '{}',
  first_ts INTEGER,
  last_ts INTEGER,
  last_stop_reason TEXT,
  mtime_ms REAL NOT NULL,
  size_bytes INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_cwd ON sessions(cwd);
CREATE INDEX IF NOT EXISTS idx_sessions_last_ts ON sessions(last_ts);
CREATE TABLE IF NOT EXISTS turns (
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  ts INTEGER,
  text TEXT,
  tool_uses TEXT NOT NULL DEFAULT '[]',
  model TEXT,
  tok_input INTEGER,
  tok_output INTEGER,
  tok_cache_write INTEGER,
  tok_cache_read INTEGER,
  stop_reason TEXT,
  message_id TEXT,
  kind TEXT,
  PRIMARY KEY (session_id, seq)
);
CREATE VIRTUAL TABLE IF NOT EXISTS turns_fts USING fts5(session_id UNINDEXED, text);
CREATE TABLE IF NOT EXISTS subagents (
  session_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  agent_type TEXT,
  description TEXT,
  model TEXT,
  prompt TEXT,
  turns INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  tool_histogram TEXT NOT NULL DEFAULT '{}',
  tok_input INTEGER NOT NULL DEFAULT 0,
  tok_output INTEGER NOT NULL DEFAULT 0,
  tok_cache_write INTEGER NOT NULL DEFAULT 0,
  tok_cache_read INTEGER NOT NULL DEFAULT 0,
  first_ts INTEGER,
  last_ts INTEGER,
  finished INTEGER,
  last_stop_reason TEXT,
  PRIMARY KEY (session_id, agent_id)
);
CREATE TABLE IF NOT EXISTS session_models (
  session_id TEXT NOT NULL,
  scope TEXT NOT NULL,            -- 'main' for the session itself, otherwise the agent id
  model TEXT NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  tok_input INTEGER NOT NULL DEFAULT 0,
  tok_output INTEGER NOT NULL DEFAULT 0,
  tok_cache_write INTEGER NOT NULL DEFAULT 0,
  tok_cache_read INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, scope, model)
);
`;

export interface IndexStats {
  scanned: number;
  reindexed: number;
  removed: number;
  durationMs: number;
}

export interface SearchHit {
  sessionId: string;
  role: string;
  ts: number | null;
  snippet: string;
  title: string | null;
  cwd: string | null;
}

interface SessionRow {
  id: string;
  file_path: string;
  project_dir: string;
  cwd: string | null;
  git_branch: string | null;
  title: string | null;
  first_prompt: string | null;
  model: string | null;
  provider: string | null;
  version: string | null;
  turn_count: number;
  assistant_turns: number;
  tool_calls: number;
  agent_count: number;
  tok_input: number;
  tok_output: number;
  tok_cache_write: number;
  tok_cache_read: number;
  tok_thinking: number;
  tool_histogram: string;
  first_ts: number | null;
  last_ts: number | null;
  last_stop_reason: string | null;
  mtime_ms: number;
  size_bytes: number;
}

interface SubagentRow {
  session_id: string;
  agent_id: string;
  file_path: string;
  agent_type: string | null;
  description: string | null;
  model: string | null;
  prompt: string | null;
  turns: number;
  tool_calls: number;
  tool_histogram: string;
  tok_input: number;
  tok_output: number;
  tok_cache_write: number;
  tok_cache_read: number;
  first_ts: number | null;
  last_ts: number | null;
  finished: number | null;
  last_stop_reason: string | null;
}

interface ModelAggRow {
  key: string;
  model: string;
  messages: number;
  tok_input: number;
  tok_output: number;
  tok_cache_write: number;
  tok_cache_read: number;
}

/** Fold a subagent transcript's usage/tools into its parent session's totals. */
function mergeSubagent(parent: Omit<Session, "costUsd">, sub: Omit<Session, "costUsd">): void {
  // Prompts stay the user's own: a subagent's first user line is its brief, not a prompt.
  parent.assistantTurns += sub.assistantTurns;
  parent.toolCalls += sub.toolCalls;
  parent.usage.input += sub.usage.input;
  parent.usage.output += sub.usage.output;
  parent.usage.cacheWrite += sub.usage.cacheWrite;
  parent.usage.cacheRead += sub.usage.cacheRead;
  parent.usage.thinking += sub.usage.thinking;
  for (const [tool, count] of Object.entries(sub.toolHistogram)) {
    parent.toolHistogram[tool] = (parent.toolHistogram[tool] ?? 0) + count;
  }
  if (sub.firstTs !== null && (parent.firstTs === null || sub.firstTs < parent.firstTs)) {
    parent.firstTs = sub.firstTs;
  }
  if (sub.lastTs !== null && (parent.lastTs === null || sub.lastTs > parent.lastTs)) {
    parent.lastTs = sub.lastTs;
  }
  if (!parent.model && sub.model) parent.model = sub.model;
  if (!parent.provider && sub.provider) parent.provider = sub.provider;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function readMeta(path: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type ModelMap = Map<string, { messages: number; usage: TokenUsage }>;

function modelMapToList(map: ModelMap): ModelUsage[] {
  return [...map.entries()].map(([model, v]) => ({ model, messages: v.messages, usage: v.usage, costUsd: null }));
}

/** Describe one subagent. Meta file wins; the parent's Agent call fills any gaps. */
function buildSubagent(path: string, sessionId: string, sp: ParsedSession, calls: Map<string, AgentCall>): Subagent {
  const meta = readMeta(path.replace(/\.jsonl$/, ".meta.json"));
  const toolUseId = str(meta?.toolUseId);
  const call = toolUseId ? calls.get(toolUseId) ?? null : null;
  const s = sp.session;
  return {
    sessionId,
    agentId: basename(path, ".jsonl"),
    filePath: path,
    agentType: str(meta?.agentType) ?? call?.subagentType ?? null,
    description: str(meta?.description) ?? call?.description ?? null,
    model: s.model ?? str(meta?.model) ?? call?.model ?? null,
    prompt: sp.prompts[0]?.text ?? call?.prompt ?? null,
    turns: s.assistantTurns,
    toolCalls: s.toolCalls,
    toolHistogram: s.toolHistogram,
    usage: s.usage,
    firstTs: s.firstTs,
    lastTs: s.lastTs,
    finished: typeof meta?.finished === "boolean" ? meta.finished : null,
    lastStopReason: s.lastStopReason,
    models: modelMapToList(sp.modelUsage),
    costUsd: null,
  };
}

export class Indexer {
  readonly db: Database;
  private pricing: PricingTable;
  private ftsAvailable = true;

  constructor(opts: { dbPath?: string; pricing?: PricingTable } = {}) {
    const path = opts.dbPath ?? indexDbPath();
    mkdirSync(dirname(path), { recursive: true });
    this.db = openDatabase(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    // CLI and server can write the same index concurrently; wait instead of failing.
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    const uv = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (uv.user_version !== SCHEMA_VERSION) {
      this.db.exec(
        "DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS turns; DROP TABLE IF EXISTS turns_fts; DROP TABLE IF EXISTS subagents; DROP TABLE IF EXISTS session_models;",
      );
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    }
    try {
      this.db.exec(SCHEMA);
    } catch {
      // FTS5 may be unavailable — retry without the virtual table.
      this.ftsAvailable = false;
      this.db.exec(SCHEMA.replace(/CREATE VIRTUAL TABLE[\s\S]*?turns_fts[^;]*;/m, ""));
    }
    this.pricing = opts.pricing ?? mergedPricing();
  }

  close(): void {
    this.db.close();
  }

  /** Scan projectsDir and (re)index new/changed session files. */
  async indexAll(projectsDir = claudePaths().projects): Promise<IndexStats> {
    const t0 = Date.now();
    const stats: IndexStats = { scanned: 0, reindexed: 0, removed: 0, durationMs: 0 };
    if (!existsSync(projectsDir)) {
      stats.durationMs = Date.now() - t0;
      return stats;
    }

    // A session is a top-level <project>/<sessionId>.jsonl plus any nested
    // subagent transcripts, which share the parent's sessionId.
    interface Group {
      id: string;
      topPath: string;
      projectDir: string;
      mtimeMs: number;
      size: number;
      subs: string[];
    }
    const groups = new Map<string, Group>();
    let entries: string[] = [];
    try {
      entries = readdirSync(projectsDir, { recursive: true }) as string[];
    } catch {
      entries = [];
    }
    for (const rel of entries) {
      if (!rel.endsWith(".jsonl")) continue;
      const parts = rel.split("/");
      if (parts.length < 2) continue;
      const full = join(projectsDir, rel);
      try {
        const st = statSync(full);
        if (!st.isFile()) continue;
        const projectDir = parts[0]!;
        const isTop = parts.length === 2;
        const id = isTop ? basename(rel, ".jsonl") : parts[1]!;
        let g = groups.get(id);
        if (!g) {
          g = { id, topPath: "", projectDir, mtimeMs: 0, size: 0, subs: [] };
          groups.set(id, g);
        }
        g.mtimeMs = Math.max(g.mtimeMs, st.mtimeMs);
        g.size += st.size;
        if (isTop) g.topPath = full;
        else g.subs.push(full);
      } catch {
        // vanished mid-scan
      }
    }
    // Orphan subagent dirs (parent transcript gone) can't form a session.
    for (const [id, g] of groups) if (!g.topPath) groups.delete(id);
    stats.scanned = groups.size;

    const known = new Map<string, { mtimeMs: number; size: number; sessionId: string | null }>();
    for (const row of this.db.prepare("SELECT path, mtime_ms, size, session_id FROM files").all() as {
      path: string;
      mtime_ms: number;
      size: number;
      session_id: string | null;
    }[]) {
      known.set(row.path, { mtimeMs: row.mtime_ms, size: row.size, sessionId: row.session_id });
    }

    // Remove sessions whose top-level transcript disappeared.
    const liveTops = new Set([...groups.values()].map((g) => g.topPath));
    for (const [path, info] of known) {
      if (liveTops.has(path)) continue;
      this.removeFile(path, info.sessionId);
      stats.removed++;
    }

    for (const g of groups.values()) {
      const prev = known.get(g.topPath);
      if (prev && prev.mtimeMs === g.mtimeMs && prev.size === g.size) continue;
      try {
        const parsed = await parseSessionFile(g.topPath, g.projectDir, g.id);
        const { session, turns } = parsed;
        const subagents: Subagent[] = [];
        for (const sub of g.subs) {
          try {
            const sp = await parseSessionFile(sub, g.projectDir, g.id);
            mergeSubagent(session, sp.session);
            subagents.push(buildSubagent(sub, session.id, sp, parsed.agentCalls));
          } catch {
            // skip unreadable subagent log
          }
        }
        session.agentCount = subagents.length;
        this.writeFile(g.topPath, session, turns, subagents, parsed.modelUsage);
        stats.reindexed++;
      } catch {
        // unreadable/corrupt — skip; will retry next run
      }
    }

    stats.durationMs = Date.now() - t0;
    return stats;
  }

  private removeFile(path: string, sessionId: string | null): void {
    this.db.exec("BEGIN");
    try {
      if (sessionId) {
        this.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
        this.db.prepare("DELETE FROM turns WHERE session_id = ?").run(sessionId);
        this.db.prepare("DELETE FROM subagents WHERE session_id = ?").run(sessionId);
        this.db.prepare("DELETE FROM session_models WHERE session_id = ?").run(sessionId);
        if (this.ftsAvailable) this.db.prepare("DELETE FROM turns_fts WHERE session_id = ?").run(sessionId);
      }
      this.db.prepare("DELETE FROM files WHERE path = ?").run(path);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  private writeFile(
    path: string,
    session: Omit<Session, "costUsd">,
    turns: Turn[],
    subagents: Subagent[],
    mainModels: ModelMap,
  ): void {
    const upsertSession = this.db.prepare(`
      INSERT INTO sessions (id, file_path, project_dir, cwd, git_branch, title, first_prompt,
        model, provider, version, turn_count, assistant_turns, tool_calls, agent_count,
        tok_input, tok_output, tok_cache_write, tok_cache_read, tok_thinking,
        tool_histogram, first_ts, last_ts, last_stop_reason, mtime_ms, size_bytes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        file_path=excluded.file_path, project_dir=excluded.project_dir, cwd=excluded.cwd,
        git_branch=excluded.git_branch, title=excluded.title, first_prompt=excluded.first_prompt,
        model=excluded.model, provider=excluded.provider, version=excluded.version,
        turn_count=excluded.turn_count, assistant_turns=excluded.assistant_turns,
        tool_calls=excluded.tool_calls, agent_count=excluded.agent_count,
        tok_input=excluded.tok_input, tok_output=excluded.tok_output,
        tok_cache_write=excluded.tok_cache_write, tok_cache_read=excluded.tok_cache_read,
        tok_thinking=excluded.tok_thinking, tool_histogram=excluded.tool_histogram,
        first_ts=excluded.first_ts, last_ts=excluded.last_ts, last_stop_reason=excluded.last_stop_reason,
        mtime_ms=excluded.mtime_ms, size_bytes=excluded.size_bytes
    `);
    const insertTurn = this.db.prepare(`
      INSERT OR REPLACE INTO turns (session_id, seq, role, ts, text, tool_uses, model,
        tok_input, tok_output, tok_cache_write, tok_cache_read, stop_reason, message_id, kind)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const insertAgent = this.db.prepare(`
      INSERT OR REPLACE INTO subagents (session_id, agent_id, file_path, agent_type, description, model,
        prompt, turns, tool_calls, tool_histogram, tok_input, tok_output, tok_cache_write, tok_cache_read,
        first_ts, last_ts, finished, last_stop_reason)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const insertModel = this.db.prepare(`
      INSERT OR REPLACE INTO session_models (session_id, scope, model, messages,
        tok_input, tok_output, tok_cache_write, tok_cache_read)
      VALUES (?,?,?,?,?,?,?,?)
    `);
    const insertFts = this.ftsAvailable
      ? this.db.prepare("INSERT INTO turns_fts (session_id, text) VALUES (?, ?)")
      : null;

    this.db.exec("BEGIN");
    try {
      upsertSession.run(
        session.id, session.filePath, session.projectDir, session.cwd, session.gitBranch,
        session.title, session.firstPrompt, session.model, session.provider, session.version,
        session.turnCount, session.assistantTurns, session.toolCalls, session.agentCount,
        session.usage.input, session.usage.output, session.usage.cacheWrite,
        session.usage.cacheRead, session.usage.thinking,
        JSON.stringify(session.toolHistogram), session.firstTs, session.lastTs,
        session.lastStopReason, session.mtimeMs, session.sizeBytes,
      );
      this.db.prepare("DELETE FROM turns WHERE session_id = ?").run(session.id);
      this.db.prepare("DELETE FROM subagents WHERE session_id = ?").run(session.id);
      this.db.prepare("DELETE FROM session_models WHERE session_id = ?").run(session.id);
      if (this.ftsAvailable) this.db.prepare("DELETE FROM turns_fts WHERE session_id = ?").run(session.id);
      for (const t of turns) {
        insertTurn.run(
          session.id, t.seq, t.role, t.ts, t.text, JSON.stringify(t.toolUses), t.model,
          t.usage?.input ?? null, t.usage?.output ?? null, t.usage?.cacheWrite ?? null,
          t.usage?.cacheRead ?? null, t.stopReason, t.messageId, t.kind,
        );
        if (insertFts && t.text) insertFts.run(session.id, t.text);
      }
      for (const [model, v] of mainModels) {
        insertModel.run(session.id, "main", model, v.messages,
          v.usage.input, v.usage.output, v.usage.cacheWrite, v.usage.cacheRead);
      }
      for (const a of subagents) {
        insertAgent.run(
          session.id, a.agentId, a.filePath, a.agentType, a.description, a.model, a.prompt,
          a.turns, a.toolCalls, JSON.stringify(a.toolHistogram),
          a.usage.input, a.usage.output, a.usage.cacheWrite, a.usage.cacheRead,
          a.firstTs, a.lastTs, a.finished === null ? null : a.finished ? 1 : 0, a.lastStopReason,
        );
        for (const m of a.models) {
          insertModel.run(session.id, a.agentId, m.model, m.messages,
            m.usage.input, m.usage.output, m.usage.cacheWrite, m.usage.cacheRead);
        }
      }
      this.db
        .prepare(
          `INSERT INTO files (path, mtime_ms, size, session_id, indexed_at) VALUES (?,?,?,?,?)
           ON CONFLICT(path) DO UPDATE SET mtime_ms=excluded.mtime_ms, size=excluded.size,
             session_id=excluded.session_id, indexed_at=excluded.indexed_at`,
        )
        .run(path, session.mtimeMs, session.sizeBytes, session.id, Date.now());
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Price one model's aggregated usage with its own rate. */
  private priced(model: string, messages: number, usage: TokenUsage): ModelUsage {
    const price = priceFor(model, this.pricing);
    return { model, messages, usage, costUsd: price ? costUsd(usage, price) : null };
  }

  private modelRowsToUsage(rows: ModelAggRow[]): Map<string, ModelUsage[]> {
    const out = new Map<string, ModelUsage[]>();
    for (const r of rows) {
      const usage: TokenUsage = {
        input: r.tok_input,
        output: r.tok_output,
        cacheWrite: r.tok_cache_write,
        cacheRead: r.tok_cache_read,
        thinking: 0,
      };
      const list = out.get(r.key) ?? [];
      list.push(this.priced(r.model, r.messages, usage));
      out.set(r.key, list);
    }
    return out;
  }

  private static readonly MODEL_SUMS = `SUM(messages) AS messages, SUM(tok_input) AS tok_input,
    SUM(tok_output) AS tok_output, SUM(tok_cache_write) AS tok_cache_write, SUM(tok_cache_read) AS tok_cache_read`;

  /** Models per session, summed over the session and all its agents. */
  private allSessionModels(): Map<string, ModelUsage[]> {
    const rows = this.db
      .prepare(`SELECT session_id AS key, model, ${Indexer.MODEL_SUMS} FROM session_models GROUP BY session_id, model`)
      .all() as unknown as ModelAggRow[];
    return this.modelRowsToUsage(rows);
  }

  private sessionModels(sessionId: string): ModelUsage[] {
    const rows = this.db
      .prepare(`SELECT session_id AS key, model, ${Indexer.MODEL_SUMS} FROM session_models WHERE session_id = ? GROUP BY model`)
      .all(sessionId) as unknown as ModelAggRow[];
    return this.modelRowsToUsage(rows).get(sessionId) ?? [];
  }

  /** Models per agent of one session, keyed by agent id. */
  private agentModels(sessionId: string): Map<string, ModelUsage[]> {
    const rows = this.db
      .prepare(
        `SELECT scope AS key, model, ${Indexer.MODEL_SUMS} FROM session_models
         WHERE session_id = ? AND scope <> 'main' GROUP BY scope, model`,
      )
      .all(sessionId) as unknown as ModelAggRow[];
    return this.modelRowsToUsage(rows);
  }

  private rowToSession(row: SessionRow, models: ModelUsage[]): Session {
    const usage: TokenUsage = {
      input: row.tok_input,
      output: row.tok_output,
      cacheWrite: row.tok_cache_write,
      cacheRead: row.tok_cache_read,
      thinking: row.tok_thinking,
    };
    return {
      id: row.id,
      filePath: row.file_path,
      projectDir: row.project_dir,
      cwd: row.cwd,
      gitBranch: row.git_branch,
      title: row.title,
      firstPrompt: row.first_prompt,
      model: primaryModel(models) ?? row.model,
      provider: row.provider,
      version: row.version,
      turnCount: row.turn_count,
      assistantTurns: row.assistant_turns,
      toolCalls: row.tool_calls,
      agentCount: row.agent_count,
      usage,
      toolHistogram: JSON.parse(row.tool_histogram) as Record<string, number>,
      firstTs: row.first_ts,
      lastTs: row.last_ts,
      lastStopReason: row.last_stop_reason,
      mtimeMs: row.mtime_ms,
      sizeBytes: row.size_bytes,
      models,
      costUsd: sumCost(models),
    };
  }

  private rowToSubagent(row: SubagentRow, models: ModelUsage[]): Subagent {
    const usage: TokenUsage = {
      input: row.tok_input,
      output: row.tok_output,
      cacheWrite: row.tok_cache_write,
      cacheRead: row.tok_cache_read,
      thinking: 0,
    };
    return {
      sessionId: row.session_id,
      agentId: row.agent_id,
      filePath: row.file_path,
      agentType: row.agent_type,
      description: row.description,
      model: primaryModel(models) ?? row.model,
      prompt: row.prompt,
      turns: row.turns,
      toolCalls: row.tool_calls,
      toolHistogram: JSON.parse(row.tool_histogram) as Record<string, number>,
      usage,
      firstTs: row.first_ts,
      lastTs: row.last_ts,
      finished: row.finished === null ? null : row.finished === 1,
      lastStopReason: row.last_stop_reason,
      models,
      costUsd: sumCost(models),
    };
  }

  filePathFor(id: string): string | null {
    const row = this.db.prepare("SELECT file_path FROM sessions WHERE id = ?").get(id) as
      | { file_path: string }
      | undefined;
    return row?.file_path ?? null;
  }

  listSessions(): Session[] {
    const rows = this.db
      .prepare("SELECT * FROM sessions ORDER BY last_ts DESC NULLS LAST")
      .all() as unknown as SessionRow[];
    const models = this.allSessionModels();
    return rows.map((r) => this.rowToSession(r, models.get(r.id) ?? []));
  }

  getSession(id: string): Session | null {
    const row = this.db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as unknown as
      | SessionRow
      | undefined;
    return row ? this.rowToSession(row, this.sessionModels(id)) : null;
  }

  /** Subagents fanned out by a session, earliest first. */
  getSubagents(sessionId: string): Subagent[] {
    const rows = this.db
      .prepare("SELECT * FROM subagents WHERE session_id = ? ORDER BY first_ts IS NULL, first_ts, agent_id")
      .all(sessionId) as unknown as SubagentRow[];
    const models = this.agentModels(sessionId);
    return rows.map((r) => this.rowToSubagent(r, models.get(r.agent_id) ?? []));
  }

  /** Everything the user typed, in full, in order (prompts and slash commands). */
  getPrompts(sessionId: string): Prompt[] {
    const rows = this.db
      .prepare(
        "SELECT seq, ts, text, kind FROM turns WHERE session_id = ? AND kind IN ('prompt','command') AND text IS NOT NULL ORDER BY seq",
      )
      .all(sessionId) as { seq: number; ts: number | null; text: string; kind: PromptKind }[];
    return rows.map((r) => ({ seq: r.seq, ts: r.ts, text: r.text, kind: r.kind }));
  }

  getTurns(sessionId: string): Turn[] {
    const rows = this.db
      .prepare("SELECT * FROM turns WHERE session_id = ? ORDER BY seq")
      .all(sessionId) as {
      session_id: string;
      seq: number;
      role: string;
      ts: number | null;
      text: string | null;
      tool_uses: string;
      model: string | null;
      tok_input: number | null;
      tok_output: number | null;
      tok_cache_write: number | null;
      tok_cache_read: number | null;
      stop_reason: string | null;
      message_id: string | null;
      kind: PromptKind | null;
    }[];
    return rows.map((r) => ({
      sessionId: r.session_id,
      seq: r.seq,
      role: r.role as "user" | "assistant",
      ts: r.ts,
      text: r.text,
      toolUses: JSON.parse(r.tool_uses) as string[],
      model: r.model,
      usage:
        r.tok_input === null
          ? null
          : {
              input: r.tok_input,
              output: r.tok_output ?? 0,
              cacheWrite: r.tok_cache_write ?? 0,
              cacheRead: r.tok_cache_read ?? 0,
              thinking: 0,
            },
      stopReason: r.stop_reason,
      messageId: r.message_id,
      kind: r.kind,
    }));
  }

  /** Prompts per day (tool results excluded), for the activity sparkline. */
  dailyActivity(sinceMs: number): { day: string; turns: number; sessions: number }[] {
    return this.db
      .prepare(
        `SELECT date(ts/1000, 'unixepoch', 'localtime') AS day,
                COUNT(*) AS turns,
                COUNT(DISTINCT session_id) AS sessions
         FROM turns WHERE ts IS NOT NULL AND ts >= ? AND kind IN ('prompt','command')
         GROUP BY day ORDER BY day`,
      )
      .all(sinceMs) as { day: string; turns: number; sessions: number }[];
  }

  search(query: string, limit = 50): SearchHit[] {
    const q = query.trim();
    if (!q) return [];
    if (this.ftsAvailable) {
      const match = q
        .split(/\s+/)
        .map((t) => `"${t.replace(/"/g, '""')}"`)
        .join(" ");
      try {
        const rows = this.db
          .prepare(
            `SELECT session_id, snippet(turns_fts, 1, '«', '»', '…', 14) AS snippet
             FROM turns_fts WHERE turns_fts MATCH ? ORDER BY rank LIMIT ?`,
          )
          .all(match, limit) as { session_id: string; snippet: string }[];
        return rows.map((r) => {
          const s = this.getSession(r.session_id);
          return {
            sessionId: r.session_id,
            role: "",
            ts: null,
            snippet: r.snippet,
            title: s?.title ?? s?.firstPrompt ?? null,
            cwd: s?.cwd ?? null,
          };
        });
      } catch {
        // fall through to LIKE
      }
    }
    const rows = this.db
      .prepare(
        `SELECT t.session_id, t.role, t.ts, substr(t.text, 1, 200) AS snippet,
                s.title, s.first_prompt, s.cwd
         FROM turns t JOIN sessions s ON s.id = t.session_id
         WHERE t.text LIKE ? ORDER BY t.ts DESC LIMIT ?`,
      )
      .all(`%${q}%`, limit) as {
      session_id: string;
      role: string;
      ts: number | null;
      snippet: string;
      title: string | null;
      first_prompt: string | null;
      cwd: string | null;
    }[];
    return rows.map((r) => ({
      sessionId: r.session_id,
      role: r.role,
      ts: r.ts,
      snippet: r.snippet,
      title: r.title ?? r.first_prompt,
      cwd: r.cwd,
    }));
  }
}
