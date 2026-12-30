import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Indexer } from "../src/indexer.js";
import { primaryModel, sumCost, unpricedModels } from "../src/models.js";
import { writeJsonl } from "./fixtures.js";
import type { ModelUsage } from "../src/types.js";

const usage = (input: number, output: number) => ({ input, output, cacheWrite: 0, cacheRead: 0, thinking: 0 });
const m = (model: string, tokens: number, costUsd: number | null): ModelUsage => ({
  model,
  messages: 1,
  usage: usage(tokens, 0),
  costUsd,
});

describe("model helpers", () => {
  it("sums only priced models and reports the rest as unpriced", () => {
    const list = [m("claude-sonnet-4-5", 100, 0.5), m("acme-7b", 900, null), m("claude-haiku-4-5", 50, 0.25)];
    expect(sumCost(list)).toBeCloseTo(0.75);
    expect(unpricedModels(list)).toEqual(["acme-7b"]);
  });

  it("reports no total when nothing is priced", () => {
    expect(sumCost([m("acme-7b", 10, null)])).toBeNull();
  });

  it("names the session after the model that did the most work", () => {
    expect(primaryModel([m("a", 10, null), m("b", 500, null), m("c", 40, null)])).toBe("b");
    expect(primaryModel([])).toBeNull();
  });
});

describe("per-model cost", () => {
  it("prices each message on its own model and sums them", async () => {
    const base = mkdtempSync(join(tmpdir(), "ccpulse-models-"));
    const projects = join(base, "projects");
    const line = (id: string, model: string, input: number, output: number) => ({
      parentUuid: `p-${id}`,
      type: "assistant",
      sessionId: "multi",
      timestamp: "2026-03-01T10:00:00Z",
      message: { id, model, usage: { input_tokens: input, output_tokens: output }, content: [] },
    });
    writeJsonl(join(projects, "-tmp-multi"), "multi.jsonl", [
      line("m1", "claude-sonnet-4-5", 100, 50),   // $0.00105 at sonnet rates
      line("m2", "claude-haiku-4-5", 200, 100),   // $0.0007 at haiku rates
      line("m3", "acme-7b", 1000, 1000),          // no price
      line("m1", "claude-sonnet-4-5", 100, 50),   // duplicate message id: not counted twice
    ]);

    const idx = new Indexer({ dbPath: join(base, "index.db") });
    await idx.indexAll(projects);
    const s = idx.getSession("multi");
    expect(s).not.toBeNull();
    expect(s!.models.map((x) => x.model).sort()).toEqual(["acme-7b", "claude-haiku-4-5", "claude-sonnet-4-5"]);
    const sonnet = s!.models.find((x) => x.model === "claude-sonnet-4-5")!;
    expect(sonnet.messages).toBe(1);
    expect(sonnet.costUsd).toBeCloseTo(0.00105, 6);
    expect(s!.costUsd).toBeCloseTo(0.00105 + 0.0007, 6);
    expect(unpricedModels(s!.models)).toEqual(["acme-7b"]);
    expect(s!.model).toBe("acme-7b"); // most tokens, even though it is unpriced
    idx.close();
  });
});
