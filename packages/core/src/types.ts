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
  turnCount: number;    // user turns
  assistantTurns: number;
  toolCalls: number;
  usage: TokenUsage;
  toolHistogram: Record<string, number>;
  firstTs: number | null;
  lastTs: number | null;
  lastStopReason: string | null;
  /** mtime/size at index time, for incremental re-index. */
  mtimeMs: number;
  sizeBytes: number;
  /** Derived: cost in USD, null if model pricing unknown. */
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