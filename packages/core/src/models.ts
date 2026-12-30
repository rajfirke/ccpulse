import { totalTokens } from "./agents.js";
import type { ModelUsage } from "./types.js";

/**
 * Total cost across models. Each model was priced on its own, so a session that
 * switched models is summed correctly. Null when no model has a price.
 */
export function sumCost(models: ModelUsage[]): number | null {
  const priced = models.filter((m) => m.costUsd !== null);
  if (!priced.length) return null;
  return priced.reduce((acc, m) => acc + (m.costUsd ?? 0), 0);
}

/** The model that carried the most tokens; it names the session in the list. */
export function primaryModel(models: ModelUsage[]): string | null {
  let best: ModelUsage | null = null;
  for (const m of models) {
    if (!best || totalTokens(m.usage) > totalTokens(best.usage)) best = m;
  }
  return best?.model ?? null;
}

/** Models that did real work but have no price, so the total is incomplete. */
export function unpricedModels(models: ModelUsage[]): string[] {
  return models
    .filter((m) => m.costUsd === null && totalTokens(m.usage) > 0)
    .map((m) => m.model);
}
