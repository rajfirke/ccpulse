import { describe, expect, it } from "vitest";
import { agentStats, agentDurationMs } from "../src/agents.js";
import type { Subagent } from "../src/types.js";

const agent = (over: Partial<Subagent>): Subagent => ({
  sessionId: "s",
  agentId: "a",
  filePath: "/x",
  agentType: "explore",
  description: null,
  model: "sonnet",
  prompt: null,
  turns: 2,
  toolCalls: 3,
  toolHistogram: { Bash: 2, Read: 1 },
  usage: { input: 100, output: 50, cacheWrite: 0, cacheRead: 0, thinking: 0 },
  firstTs: 1_000,
  lastTs: 61_000,
  finished: true,
  lastStopReason: "end_turn",
  costUsd: 0.5,
  ...over,
});

describe("agentStats", () => {
  it("aggregates counts, tokens, cost, duration and tools", () => {
    const s = agentStats([
      agent({ agentId: "a1", firstTs: 0, lastTs: 60_000 }),
      agent({ agentId: "a2", firstTs: 0, lastTs: 180_000, finished: false, model: "haiku", costUsd: null,
        toolHistogram: { Bash: 5 } }),
      agent({ agentId: "a3", finished: null, model: null, costUsd: 0.25, firstTs: null, lastTs: null }),
    ]);
    expect(s.count).toBe(3);
    expect(s.finished).toBe(1);
    expect(s.unknownStatus).toBe(1);
    expect(s.totalTokens).toBe(450);
    expect(s.costUsd).toBeCloseTo(0.75);
    expect(s.pricedCount).toBe(2);
    expect(s.models).toEqual(["haiku", "sonnet"]);
    expect(s.topTools[0]).toEqual({ name: "Bash", count: 9 }); // 2 + 5 + 2
    expect(s.longest).toEqual({ agentId: "a2", durationMs: 180_000 });
    expect(s.avgDurationMs).toBe(120_000);
  });

  it("reports null cost when nothing is priced", () => {
    expect(agentStats([agent({ costUsd: null })]).costUsd).toBeNull();
  });

  it("handles no agents", () => {
    const s = agentStats([]);
    expect(s.count).toBe(0);
    expect(s.avgDurationMs).toBeNull();
    expect(s.longest).toBeNull();
  });

  it("duration is null without both timestamps", () => {
    expect(agentDurationMs({ firstTs: 5, lastTs: null })).toBeNull();
    expect(agentDurationMs({ firstTs: 5, lastTs: 3 })).toBe(0);
  });
});
