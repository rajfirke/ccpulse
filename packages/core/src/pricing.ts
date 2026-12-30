import type { PricingEntry, TokenUsage } from "./types.js";

/**
 * Bundled price table (USD per million tokens). Matched by substring,
 * longest key first. Unknown models return null — never guess.
 * Override/extend via config.pricingOverrides.
 */
const BUILTIN: Record<string, PricingEntry> = {
  "claude-opus-4": { inputPerMTok: 15, outputPerMTok: 75, cacheWritePerMTok: 18.75, cacheReadPerMTok: 1.5 },
  "claude-sonnet-4": { inputPerMTok: 3, outputPerMTok: 15, cacheWritePerMTok: 3.75, cacheReadPerMTok: 0.3 },
  "claude-haiku-4": { inputPerMTok: 1, outputPerMTok: 5, cacheWritePerMTok: 1.25, cacheReadPerMTok: 0.1 },
  "claude-3-7-sonnet": { inputPerMTok: 3, outputPerMTok: 15, cacheWritePerMTok: 3.75, cacheReadPerMTok: 0.3 },
  "claude-3-5-sonnet": { inputPerMTok: 3, outputPerMTok: 15, cacheWritePerMTok: 3.75, cacheReadPerMTok: 0.3 },
  "claude-3-5-haiku": { inputPerMTok: 0.8, outputPerMTok: 4, cacheWritePerMTok: 1, cacheReadPerMTok: 0.08 },
  "claude-3-opus": { inputPerMTok: 15, outputPerMTok: 75, cacheWritePerMTok: 18.75, cacheReadPerMTok: 1.5 },
  "claude-3-haiku": { inputPerMTok: 0.25, outputPerMTok: 1.25, cacheWritePerMTok: 0.3, cacheReadPerMTok: 0.03 },
  "gpt-5": { inputPerMTok: 1.25, outputPerMTok: 10, cacheReadPerMTok: 0.125 },
  "gpt-4o": { inputPerMTok: 2.5, outputPerMTok: 10, cacheReadPerMTok: 1.25 },
  "gemini-2.5-pro": { inputPerMTok: 1.25, outputPerMTok: 10 },
};

export type PricingTable = Record<string, PricingEntry>;

export function mergedPricing(overrides: PricingTable = {}): PricingTable {
  return { ...BUILTIN, ...overrides };
}

/** Longest-substring match so "claude-sonnet-4-5" hits "claude-sonnet-4". */
export function priceFor(model: string | null, table: PricingTable): PricingEntry | null {
  if (!model) return null;
  const m = model.toLowerCase();
  let best: PricingEntry | null = null;
  let bestLen = -1;
  for (const [key, entry] of Object.entries(table)) {
    if (m.includes(key) && key.length > bestLen) {
      best = entry;
      bestLen = key.length;
    }
  }
  return best;
}

export function costUsd(usage: TokenUsage, entry: PricingEntry): number {
  const m = 1_000_000;
  return (
    (usage.input * entry.inputPerMTok) / m +
    (usage.output * entry.outputPerMTok) / m +
    (usage.cacheWrite * (entry.cacheWritePerMTok ?? entry.inputPerMTok)) / m +
    (usage.cacheRead * (entry.cacheReadPerMTok ?? entry.inputPerMTok)) / m
  );
}