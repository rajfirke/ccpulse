import {
  Indexer,
  WorkspaceResolver,
  loadConfig,
  mergedPricing,
  type CcpulseConfig,
} from "@ccpulse/core";

export interface Ctx {
  config: CcpulseConfig;
  indexer: Indexer;
  resolver: WorkspaceResolver;
}

let cached: Ctx | null = null;

/** Shared context; indexes incrementally before first use. */
export async function getCtx(): Promise<Ctx> {
  if (cached) return cached;
  const config = loadConfig();
  const indexer = new Indexer({ pricing: mergedPricing(config.pricingOverrides) });
  await indexer.indexAll();
  const resolver = new WorkspaceResolver(config);
  cached = { config, indexer, resolver };
  return cached;
}

export function closeCtx(): void {
  cached?.indexer.close();
  cached = null;
}