import { describe, expect, it } from "vitest";
import { costUsd, mergedPricing, priceFor } from "../src/pricing.js";

describe("pricing", () => {
  const table = mergedPricing();

  it("matches model families by longest substring", () => {
    expect(priceFor("claude-sonnet-4-5-20250929", table)?.inputPerMTok).toBe(3);
    expect(priceFor("claude-opus-4-1", table)?.outputPerMTok).toBe(75);
    expect(priceFor("claude-3-5-haiku-latest", table)?.inputPerMTok).toBe(0.8);
  });

  it("returns null for unknown/custom-provider models", () => {
    expect(priceFor("gateway/unlisted-model-v1", table)).toBeNull();
    expect(priceFor("acme-custom-7b", table)).toBeNull();
    expect(priceFor(null, table)).toBeNull();
  });

  it("computes cost across all token classes", () => {
    const entry = { inputPerMTok: 3, outputPerMTok: 15, cacheWritePerMTok: 3.75, cacheReadPerMTok: 0.3 };
    const cost = costUsd(
      { input: 1_000_000, output: 1_000_000, cacheWrite: 1_000_000, cacheRead: 1_000_000, thinking: 0 },
      entry,
    );
    expect(cost).toBeCloseTo(22.05, 2);
  });

  it("respects overrides", () => {
    const custom = mergedPricing({ "my-model": { inputPerMTok: 1, outputPerMTok: 2 } });
    expect(priceFor("vendor/my-model-v3", custom)?.outputPerMTok).toBe(2);
  });
});