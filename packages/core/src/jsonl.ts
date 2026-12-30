import { createReadStream } from "node:fs";
import { statSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Session, TokenUsage, Turn } from "./types.js";

export interface ParsedSession {
  session: Omit<Session, "costUsd">;
  turns: Turn[];
}

const MAX_TEXT = 20_000;

export function emptyUsage(): TokenUsage {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, thinking: 0 };
}

function addUsage(target: TokenUsage, u: Record<string, unknown> | undefined): void {
  if (!u) return;
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  target.input += num(u.input_tokens);
  target.output += num(u.output_tokens);
  target.cacheWrite += num(u.cache_creation_input_tokens);
  target.cacheRead += num(u.cache_read_input_tokens);
  const details = u.output_tokens_details as Record<string, unknown> | undefined;
  if (details) target.thinking += num(details.thinking_tokens);
}

function textFromContent(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const b of content) {
      if (b && typeof b === "object") {
        const blk = b as Record<string, unknown>;
        if (blk.type === "text" && typeof blk.text === "string") parts.push(blk.text);
      }
    }
    return parts.length ? parts.join("\n") : null;
  }
  return null;
}

function toolUsesFromContent(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const names: string[] = [];
  for (const b of content) {
    if (b && typeof b === "object") {
      const blk = b as Record<string, unknown>;
      if (blk.type === "tool_use" && typeof blk.name === "string") names.push(blk.name);
    }
  }
  return names;
}

function toEpoch(ts: unknown): number | null {
  if (typeof ts === "number") return ts;
  if (typeof ts === "string") {
    const t = Date.parse(ts);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

/**
 * Cheap pre-filter for legacy type-first lines. Returns false for the bulky
 * api-request-* / attachment / snapshot lines we never need to parse.
 * parentUuid-first lines (current format) are parsed and switched on d.type,
 * since their "type" key can come after large nested message content.
 */
function worthParsing(line: string): boolean {
  if (!line.startsWith('{"type":"')) return true;
  return (
    line.startsWith('{"type":"user"') ||
    line.startsWith('{"type":"assistant"') ||
    line.startsWith('{"type":"ai-title"') ||
    line.startsWith('{"type":"api-request-route"')
  );
}

/**
 * Stream-parse one session JSONL file into an aggregate + turns.
 * Cheap prefix checks skip the huge api-request-* blob lines before JSON.parse.
 */
export async function parseSessionFile(
  filePath: string,
  projectDir: string,
  sessionIdFromName: string,
): Promise<ParsedSession> {
  const st = statSync(filePath);
  const session: Omit<Session, "costUsd"> = {
    id: sessionIdFromName,
    filePath,
    projectDir,
    cwd: null,
    gitBranch: null,
    title: null,
    firstPrompt: null,
    model: null,
    provider: null,
    version: null,
    turnCount: 0,
    assistantTurns: 0,
    toolCalls: 0,
    usage: emptyUsage(),
    toolHistogram: {},
    firstTs: null,
    lastTs: null,
    lastStopReason: null,
    mtimeMs: st.mtimeMs,
    sizeBytes: st.size,
  };
  const turns: Turn[] = [];
  const seenMessageIds = new Set<string>();
  let seq = 0;

  const rl = createInterface({
    input: createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (line.length < 10) continue;
    if (!worthParsing(line)) continue;

    let d: Record<string, unknown>;
    try {
      d = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const kind = d.type;
    if (kind !== "user" && kind !== "assistant" && kind !== "ai-title" && kind !== "api-request-route") {
      continue;
    }
    const isUser = kind === "user";
    const isTitle = kind === "ai-title";
    const isRoute = kind === "api-request-route";

    if (isTitle) {
      if (typeof d.aiTitle === "string" && d.aiTitle) session.title = d.aiTitle;
      continue;
    }
    if (isRoute) {
      if (typeof d.provider === "string") session.provider = d.provider;
      continue;
    }

    const ts = toEpoch(d.timestamp);
    if (ts !== null) {
      if (session.firstTs === null || ts < session.firstTs) session.firstTs = ts;
      if (session.lastTs === null || ts > session.lastTs) session.lastTs = ts;
    }
    if (typeof d.cwd === "string" && !session.cwd) session.cwd = d.cwd;
    if (typeof d.gitBranch === "string" && d.gitBranch && !session.gitBranch) session.gitBranch = d.gitBranch;
    if (typeof d.version === "string" && !session.version) session.version = d.version;
    if (typeof d.sessionId === "string") session.id = d.sessionId;

    const msg = (d.message ?? {}) as Record<string, unknown>;

    if (isUser) {
      session.turnCount++;
      const text = textFromContent(msg.content);
      if (session.firstPrompt === null && text && d.isMeta !== true) {
        const trimmed = text.trim();
        if (trimmed && !trimmed.startsWith("<local-command")) {
          session.firstPrompt = trimmed.slice(0, 500);
        }
      }
      turns.push({
        sessionId: session.id,
        seq: seq++,
        role: "user",
        ts,
        text: text ? text.slice(0, MAX_TEXT) : null,
        toolUses: [],
        model: null,
        usage: null,
        stopReason: null,
        messageId: null,
      });
    } else {
      session.assistantTurns++;
      const model = typeof msg.model === "string" ? msg.model : null;
      if (model) session.model = model;
      const messageId = typeof msg.id === "string" ? msg.id : null;
      const usage = emptyUsage();
      if (messageId && seenMessageIds.has(messageId)) {
        // duplicate write of the same API message — don't double count
      } else {
        if (messageId) seenMessageIds.add(messageId);
        addUsage(usage, msg.usage as Record<string, unknown> | undefined);
        addUsage(session.usage, msg.usage as Record<string, unknown> | undefined);
      }
      const tools = toolUsesFromContent(msg.content);
      for (const t of tools) session.toolHistogram[t] = (session.toolHistogram[t] ?? 0) + 1;
      const stopReason = typeof msg.stop_reason === "string" ? msg.stop_reason : null;
      if (stopReason) session.lastStopReason = stopReason;
      turns.push({
        sessionId: session.id,
        seq: seq++,
        role: "assistant",
        ts,
        text: textFromContent(msg.content)?.slice(0, MAX_TEXT) ?? null,
        toolUses: tools,
        model,
        usage,
        stopReason,
        messageId,
      });
    }
  }

  session.toolCalls = Object.values(session.toolHistogram).reduce((a, b) => a + b, 0);
  return { session, turns };
}