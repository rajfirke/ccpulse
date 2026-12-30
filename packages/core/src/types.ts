export type SessionState =
  | "busy"        // actively generating / running tools
  | "idle"        // alive, waiting for user input
  | "needs-input" // blocked on a permission/elicitation prompt (hook-derived)
  | "ended"       // process gone
  | "unknown";

/** One row of ~/.claude/sessions/<pid>.json — the live session registry. */
export interface RegistryEntry {
  pid: number;
  sessionId: string;
  cwd: string;
  startedAt?: number;
  version?: string;
  kind?: string;
  entrypoint?: string;
  name?: string;
  status?: string; // "busy" | "idle"
  updatedAt?: number;
  statusUpdatedAt?: number;
}

export interface LiveSession extends RegistryEntry {
  alive: boolean;
  state: SessionState;
  /** Resolved workspace id (see workspaces.ts). */
  workspaceId?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  thinking: number;
}

/**
 * What a user line is.
 * prompt  — text the user typed
 * command — a slash command the user ran (/model, /clear, ...)
 * other   — tool results, injected reminders, meta lines (not user input)
 */
export type PromptKind = "prompt" | "command" | "other";

export interface Prompt {
  seq: number;
  ts: number | null;
  text: string;
  kind: PromptKind;
}

export interface Session {
  id: string;
  filePath: string;
  projectDir: string;   // encoded dir name under ~/.claude/projects
  cwd: string | null;
  gitBranch: string | null;
  title: string | null; // ai-title
  firstPrompt: string | null;
  model: string | null;
  provider: string | null;
  version: string | null;
  turnCount: number;    // user prompts + commands (tool results excluded)
  assistantTurns: number;
  toolCalls: number;    // includes agents' tool calls
  agentCount: number;   // subagents fanned out by this session
  /** Every model this session used, including its agents, each priced on its own. */
  models: ModelUsage[];
  usage: TokenUsage;    // includes agents
  toolHistogram: Record<string, number>; // includes agents
  firstTs: number | null;
  lastTs: number | null;
  lastStopReason: string | null;
  /** mtime/size at index time, for incremental re-index. */
  mtimeMs: number;
  sizeBytes: number;
  /** Derived: cost in USD, null if model pricing unknown. */
  costUsd: number | null;
}

/** Usage and cost for one model within a session or an agent. */
export interface ModelUsage {
  model: string;
  messages: number;       // assistant messages on this model (deduplicated by message id)
  usage: TokenUsage;
  costUsd: number | null; // null when this model has no price
}

/** One subagent launched by a session (a separate transcript file). */
export interface Subagent {
  sessionId: string;
  agentId: string;
  filePath: string;
  agentType: string | null;
  description: string | null;
  model: string | null;
  prompt: string | null;      // the brief the agent was launched with
  turns: number;              // assistant turns
  toolCalls: number;
  toolHistogram: Record<string, number>;
  usage: TokenUsage;
  firstTs: number | null;
  lastTs: number | null;
  finished: boolean | null;   // from its meta file when present
  lastStopReason: string | null;
  models: ModelUsage[];
  costUsd: number | null;
}

export interface Turn {
  sessionId: string;
  seq: number;
  role: "user" | "assistant";
  ts: number | null;
  text: string | null;
  toolUses: string[];
  model: string | null;
  usage: TokenUsage | null;
  stopReason: string | null;
  messageId: string | null;
  kind: PromptKind | null;    // user turns only
}

export type WorkspaceKind = "root" | "git" | "code-workspace" | "folder";

export interface Workspace {
  id: string;       // stable slug
  name: string;     // display name
  path: string;     // absolute path (for code-workspace: the .code-workspace file)
  kind: WorkspaceKind;
  /** For code-workspace: the member folder paths. */
  folders?: string[];
}

export interface SessionSummary extends Session {
  workspace: Workspace;
  live: LiveSession | null;
  state: SessionState;
}

export interface PricingEntry {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheWritePerMTok?: number;
  cacheReadPerMTok?: number;
}

export interface CcpulseConfig {
  workspaceRoots: string[];
  codeWorkspaces: string[];
  pricingOverrides: Record<string, PricingEntry>;
  notifications: boolean;
  port: number;
}

export const DEFAULT_CONFIG: CcpulseConfig = {
  workspaceRoots: [],
  codeWorkspaces: [],
  pricingOverrides: {},
  notifications: true,
  port: 7878,
};
