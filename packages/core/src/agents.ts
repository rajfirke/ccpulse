import type { Subagent, TokenUsage } from "./types.js";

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

export function totalTokens(u: TokenUsage): number {
  return u.input + u.output + u.cacheWrite + u.cacheRead;
}

export function agentDurationMs(a: Pick<Subagent, "firstTs" | "lastTs">): number | null {
  if (a.firstTs === null || a.lastTs === null) return null;
  return Math.max(0, a.lastTs - a.firstTs);
}

/** Aggregate stats across one session's agents. Pure: safe to unit test and reuse in the UI. */
export function agentStats(agents: Subagent[]): AgentStats {
  const models = new Set<string>();
  const tools = new Map<string, number>();
  let finished = 0;
  let unknownStatus = 0;
  let tokens = 0;
  let cost = 0;
  let pricedCount = 0;
  let durSum = 0;
  let durCount = 0;
  let longest: AgentStats["longest"] = null;

  for (const a of agents) {
    if (a.finished === true) finished++;
    else if (a.finished === null) unknownStatus++;
    if (a.model) models.add(a.model);
    for (const [name, n] of Object.entries(a.toolHistogram)) tools.set(name, (tools.get(name) ?? 0) + n);
    tokens += totalTokens(a.usage);
    if (a.costUsd !== null) {
      cost += a.costUsd;
      pricedCount++;
    }
    const dur = agentDurationMs(a);
    if (dur !== null) {
      durSum += dur;
      durCount++;
      if (!longest || dur > longest.durationMs) longest = { agentId: a.agentId, durationMs: dur };
    }
  }

  return {
    count: agents.length,
    finished,
    unknownStatus,
    totalTokens: tokens,
    costUsd: pricedCount ? cost : null,
    pricedCount,
    avgDurationMs: durCount ? Math.round(durSum / durCount) : null,
    models: [...models].sort(),
    topTools: [...tools.entries()]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, 5)
      .map(([name, count]) => ({ name, count })),
    longest,
  };
}
