import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudePaths } from "./paths.js";
import { DEFAULT_CONFIG, type CcpulseConfig } from "./types.js";

export function configFilePath(): string {
  return join(claudePaths().config, "config.json");
}

/**
 * Zero-config: no roots — sessions group by git toplevel (worktrees collapsed)
 * or their own cwd. Users add roots to group by parent folder instead, and
 * .code-workspace files for explicit multi-root workspaces.
 */
export function loadConfig(): CcpulseConfig {
  const path = configFilePath();
  let user: Partial<CcpulseConfig> = {};
  if (existsSync(path)) {
    try {
      user = JSON.parse(readFileSync(path, "utf8")) as Partial<CcpulseConfig>;
    } catch {
      // ignore malformed config, fall back to defaults
    }
  }
  const cfg: CcpulseConfig = {
    ...DEFAULT_CONFIG,
    ...user,
    pricingOverrides: { ...DEFAULT_CONFIG.pricingOverrides, ...(user.pricingOverrides ?? {}) },
  };
  return cfg;
}

export function saveConfig(cfg: CcpulseConfig): void {
  const path = configFilePath();
  mkdirSync(claudePaths().config, { recursive: true });
  writeFileSync(path, JSON.stringify(cfg, null, 2) + "\n", "utf8");
}