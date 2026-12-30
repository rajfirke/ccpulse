import { createReadStream, statSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Prompt, PromptKind, Session, TokenUsage, Turn } from "./types.js";

/** An Agent/Task tool call made by the parent session, keyed by its tool_use id. */
export interface AgentCall {
  subagentType: string | null;
  description: string | null;
  model: string | null;
  prompt: string | null;
}

export interface ParsedSession {
  session: Omit<Session, "costUsd">;
  turns: Turn[];
  prompts: Prompt[];
  agentCalls: Map<string, AgentCall>;
  /** Deduplicated usage per model, so each message can be priced on its own model. */
  modelUsage: Map<string, { messages: number; usage: TokenUsage }>;
}

const MAX_TEXT = 20_000;        // assistant text kept per turn
const MAX_PROMPT = 200_000;     // user prompts are kept in full (up to a generous cap)
const MAX_AGENT_PROMPT = 4_000; // the brief handed to an agent
const AGENT_TOOLS = new Set(["Agent", "Task"]);
const COMMAND_RE = /^<command-(?:name|message)>/;
const INJECTED_RE = /^(?:<system-reminder>|<local-command-stdout>|<local-command-caveat>|Caveat: The messages below)/;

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

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function collectAgentCalls(content: unknown, out: Map<string, AgentCall>): void {
  if (!Array.isArray(content)) return;
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    const blk = b as { type?: unknown; name?: unknown; id?: unknown; input?: unknown };
    if (blk.type !== "tool_use" || typeof blk.name !== "string" || !AGENT_TOOLS.has(blk.name)) continue;
    if (typeof blk.id !== "string") continue;
    const input = (blk.input ?? {}) as Record<string, unknown>;
    out.set(blk.id, {
      subagentType: str(input.subagent_type),
      description: str(input.description),
      model: str(input.model),
      prompt: str(input.prompt)?.slice(0, MAX_AGENT_PROMPT) ?? null,
    });
  }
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
 * Decide whether a user line is something the user typed.
 * Tool results, injected reminders and meta lines are "other" and never counted as prompts.
 */
export function classifyUserContent(content: unknown, isMeta: boolean): { kind: PromptKind; text: string | null } {
  if (isMeta) return { kind: "other", text: null };
  if (Array.isArray(content)) {
    for (const b of content) {
      if (b && typeof b === "object" && (b as { type?: unknown }).type === "tool_result") {
        return { kind: "other", text: null };
      }
    }
  }
  const raw = textFromContent(content);
  const text = raw?.trim() ?? "";
  if (!text || INJECTED_RE.test(text)) return { kind: "other", text: null };
  if (COMMAND_RE.test(text)) return { kind: "command", text: text.slice(0, MAX_PROMPT) };
  return { kind: "prompt", text: text.slice(0, MAX_PROMPT) };
}

type LineKind = "user" | "assistant" | "title" | "route" | null;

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

/** Stream-parse one session JSONL file into an aggregate, turns, prompts and agent calls. */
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
    agentCount: 0,
    models: [],
    usage: emptyUsage(),
    toolHistogram: {},
    firstTs: null,
    lastTs: null,
    lastStopReason: null,
    mtimeMs: st.mtimeMs,
    sizeBytes: st.size,
  };
  const turns: Turn[] = [];
  const prompts: Prompt[] = [];
  const agentCalls = new Map<string, AgentCall>();
  const modelUsage = new Map<string, { messages: number; usage: TokenUsage }>();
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

    if (kind === "ai-title") {
      if (typeof d.aiTitle === "string" && d.aiTitle) session.title = d.aiTitle;
      continue;
    }
    if (kind === "api-request-route") {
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

    if (kind === "user") {
      const c = classifyUserContent(msg.content, d.isMeta === true);
      const seqNo = seq++;
      if (c.kind !== "other") {
        session.turnCount++;
        if (c.kind === "prompt" && session.firstPrompt === null && c.text) {
          session.firstPrompt = c.text.slice(0, 500);
        }
        if (c.text) prompts.push({ seq: seqNo, ts, text: c.text, kind: c.kind });
      }
      turns.push({
        sessionId: session.id,
        seq: seqNo,
        role: "user",
        ts,
        text: c.text,
        toolUses: [],
        model: null,
        usage: null,
        stopReason: null,
        messageId: null,
        kind: c.kind,
      });
      continue;
    }

    // assistant line
    session.assistantTurns++;
    const model = typeof msg.model === "string" ? msg.model : null;
    if (model) session.model = model;
    const messageId = typeof msg.id === "string" ? msg.id : null;
    const usage = emptyUsage();
    if (!(messageId && seenMessageIds.has(messageId))) {
      if (messageId) seenMessageIds.add(messageId);
      addUsage(usage, msg.usage as Record<string, unknown> | undefined);
      addUsage(session.usage, msg.usage as Record<string, unknown> | undefined);
      // "<synthetic>" is Claude Code's placeholder for messages that made no API call.
      const key = model ?? "unknown";
      if (key !== "<synthetic>") {
        const entry = modelUsage.get(key) ?? { messages: 0, usage: emptyUsage() };
        entry.messages++;
        addUsage(entry.usage, msg.usage as Record<string, unknown> | undefined);
        modelUsage.set(key, entry);
      }
    }
    const tools = toolUsesFromContent(msg.content);
    for (const t of tools) session.toolHistogram[t] = (session.toolHistogram[t] ?? 0) + 1;
    collectAgentCalls(msg.content, agentCalls);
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
      kind: null,
    });
  }

  session.toolCalls = Object.values(session.toolHistogram).reduce((a, b) => a + b, 0);
  return { session, turns, prompts, agentCalls, modelUsage };
}
