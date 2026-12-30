import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyAttention, readAttentionEvents } from "../src/state.js";
import type { LiveSession } from "../src/types.js";

const live = (over: Partial<LiveSession> = {}): LiveSession => ({
  pid: 1,
  sessionId: "s1",
  cwd: "/tmp",
  alive: true,
  state: "busy",
  ...over,
});

describe("applyAttention", () => {
  it("flags needs-input when a prompt is newer than the last transcript write", () => {
    const out = applyAttention([live()], new Map([["s1", 2000]]), () => 1000);
    expect(out[0]!.state).toBe("needs-input");
  });

  it("clears needs-input once the transcript moves past the prompt", () => {
    const out = applyAttention([live()], new Map([["s1", 2000]]), () => 3000);
    expect(out[0]!.state).toBe("busy");
  });

  it("treats an unknown transcript mtime as still waiting", () => {
    const out = applyAttention([live()], new Map([["s1", 2000]]), () => undefined);
    expect(out[0]!.state).toBe("needs-input");
  });

  it("never flags dead sessions or sessions without notes", () => {
    const dead = applyAttention([live({ alive: false, state: "ended" })], new Map([["s1", 2000]]), () => 0);
    expect(dead[0]!.state).toBe("ended");
    const quiet = applyAttention([live()], new Map(), () => 0);
    expect(quiet[0]!.state).toBe("busy");
  });
});

describe("readAttentionEvents", () => {
  it("keeps only blocking notification types, latest per session, inside the window", () => {
    const now = 10_000_000_000;
    const path = join(mkdtempSync(join(tmpdir(), "ccpulse-ev-")), "events.jsonl");
    const rows = [
      { ts: now - 1000, event: "Notification", payload: { session_id: "a", notification_type: "permission_prompt" } },
      { ts: now - 500, event: "Notification", payload: { session_id: "a", notification_type: "permission_prompt" } },
      { ts: now - 100, event: "Notification", payload: { session_id: "b", notification_type: "idle_prompt" } },
      { ts: now - 200, event: "Notification", payload: { session_id: "c", notification_type: "elicitation_dialog" } },
      { ts: now - 13 * 3_600_000, event: "Notification", payload: { session_id: "d", notification_type: "permission_prompt" } },
      { ts: now - 50, event: "Stop", payload: { session_id: "e" } },
      "not json",
    ];
    writeFileSync(path, rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n");
    const m = readAttentionEvents(path, now);
    expect(m.get("a")).toBe(now - 500);
    expect(m.has("b")).toBe(false);
    expect(m.get("c")).toBe(now - 200);
    expect(m.has("d")).toBe(false);
    expect(m.has("e")).toBe(false);
  });
});
