import { useEffect, useRef, useState } from "react";

export type SessionState = "busy" | "idle" | "needs-input" | "ended" | "unknown";
export type PromptKind = "prompt" | "command" | "other";

export interface TokenUsage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  thinking: number;
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
  kind: string;
  folders?: string[];
}

export interface WorkspaceSummary extends Workspace {
  sessionCount: number;
  liveCount: number;
  needsInput: number;
  lastTs: number;
  tokens: number;
  costUsd: number;
  pricedCount: number;
}

export interface ModelUsage {
  model: string;
  messages: number;
  usage: TokenUsage;
  costUsd: number | null;
}

export interface SessionSummary {
  id: string;
  cwd: string | null;
  gitBranch: string | null;
  title: string | null;
  firstPrompt: string | null;
  model: string | null;
  provider: string | null;
  version: string | null;
  turnCount: number;
  assistantTurns: number;
  toolCalls: number;
  agentCount: number;
  models: ModelUsage[];
  usage: TokenUsage;
  toolHistogram: Record<string, number>;
  firstTs: number | null;
  lastTs: number | null;
  lastStopReason: string | null;
  costUsd: number | null;
  workspace: Workspace;
  live: { name?: string; status?: string; startedAt?: number } | null;
  state: SessionState;
}

export interface Subagent {
  agentId: string;
  agentType: string | null;
  description: string | null;
  model: string | null;
  prompt: string | null;
  turns: number;
  toolCalls: number;
  toolHistogram: Record<string, number>;
  usage: TokenUsage;
  firstTs: number | null;
  lastTs: number | null;
  finished: boolean | null;
  lastStopReason: string | null;
  models: ModelUsage[];
  costUsd: number | null;
}

export interface Prompt {
  seq: number;
  ts: number | null;
  text: string;
  kind: PromptKind;
}

export interface AgentStats {
  count: number;
  finished: number;
  unknownStatus: number;
  totalTokens: number;
  costUsd: number | null;
  pricedCount: number;
  avgDurationMs: number | null;
  models: string[];
  topTools: { name: string; count: number }[];
  longest: { agentId: string; durationMs: number } | null;
}

export interface SessionDetail extends SessionSummary {
  subagents: Subagent[];
  prompts: Prompt[];
  agentStats: AgentStats;
}

export interface SearchHit {
  sessionId: string;
  role: string;
  ts: number | null;
  snippet: string;
  title: string | null;
  cwd: string | null;
}

export interface StatsResponse {
  days: number;
  perWorkspace: {
    id: string;
    name: string;
    sessions: number;
    turns: number;
    input: number;
    output: number;
    cacheWrite: number;
    cacheRead: number;
    costUsd: number;
    pricedCount: number;
  }[];
  daily: { day: string; turns: number; sessions: number }[];
}

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return (await r.json()) as T;
}

export const api = {
  sessions: () => get<SessionSummary[]>("/api/sessions"),
  session: (id: string) => get<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`),
  workspaces: () => get<WorkspaceSummary[]>("/api/workspaces"),
  stats: (days: number) => get<StatsResponse>(`/api/stats?days=${days}`),
  search: (q: string) => get<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`),
};

export interface LiveEvent {
  type: "live" | "transcript" | "sessions";
  sessionId?: string;
}

/** Subscribe to the server's live feed; reconnects automatically. Returns connection state. */
export function useLiveEvents(onEvent: (e: LiveEvent) => void): boolean {
  const cb = useRef(onEvent);
  cb.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => setConnected(true);
      ws.onmessage = (msg) => {
        try {
          cb.current(JSON.parse(msg.data as string) as LiveEvent);
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      ws?.close();
    };
  }, []);

  return connected;
}
