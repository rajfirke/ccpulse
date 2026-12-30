import { describe, expect, it } from "vitest";
import { HOOK_EVENTS, hookCommand, installHooks, uninstallHooks, type Settings } from "../src/hooks.js";

const hooksOf = (s: Settings) => s.hooks as Record<string, { hooks?: { command: string }[] }[]>;

describe("hooks", () => {
  it("installs one ccpulse group per event and is idempotent", () => {
    const once = installHooks({}, "/usr/bin/node", "/opt/ccpulse/index.js");
    const twice = installHooks(once.settings, "/usr/bin/node", "/opt/ccpulse/index.js");
    for (const ev of HOOK_EVENTS) expect(hooksOf(twice.settings)[ev]).toHaveLength(1);
    expect(JSON.stringify(twice.settings)).toBe(JSON.stringify(once.settings));
  });

  it("keeps the user's own hooks and unrelated settings", () => {
    const user: Settings = {
      model: "opus",
      hooks: { Notification: [{ matcher: "", hooks: [{ type: "command", command: "say hi" }] }] },
    };
    const out = installHooks(user, "/n", "/c.js").settings;
    expect(out.model).toBe("opus");
    expect(hooksOf(out).Notification).toHaveLength(2);
    expect(hooksOf(out).Notification![0]!.hooks![0]!.command).toBe("say hi");
  });

  it("refreshes stale ccpulse entries when the install path changes", () => {
    const first = installHooks({}, "/old/node", "/old/index.js").settings;
    const moved = installHooks(first, "/new/node", "/new/index.js").settings;
    expect(hooksOf(moved).Stop).toHaveLength(1);
    expect(hooksOf(moved).Stop![0]!.hooks![0]!.command).toContain("/new/index.js");
  });

  it("uninstall removes only ccpulse entries and cleans up empty keys", () => {
    const user: Settings = {
      model: "opus",
      hooks: { Notification: [{ matcher: "", hooks: [{ type: "command", command: "say hi" }] }] },
    };
    const installed = installHooks(user, "/n", "/c.js").settings;
    const { settings, removed } = uninstallHooks(installed);
    expect(removed).toBe(HOOK_EVENTS.length);
    expect(settings).toEqual(user);
    const clean = uninstallHooks({ hooks: installHooks({}, "/n", "/c.js").settings.hooks as object });
    expect(clean.settings.hooks).toBeUndefined();
  });

  it("quotes node and script paths that contain spaces", () => {
    const cmd = hookCommand("/opt/My Node/bin/node", "/opt/My Tools/cli.js", "Stop");
    expect(cmd).toContain("'/opt/My Node/bin/node' '/opt/My Tools/cli.js' hook Stop");
    expect(cmd).toContain("|| true");
  });
});
