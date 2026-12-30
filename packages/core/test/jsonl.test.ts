import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSessionFile } from "../src/jsonl.js";
import { legacyLines, modernLines, writeJsonl } from "./fixtures.js";

describe("parseSessionFile", () => {
  it("parses legacy type-first lines", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ccpulse-"));
    const path = writeJsonl(dir, "s1.jsonl", legacyLines);
    const { session, turns } = await parseSessionFile(path, "proj", "s1");
    expect(session.title).toBe("Legacy session");
    expect(session.firstPrompt).toBe("hello world");
    expect(session.cwd).toBe("/tmp/proj");
    expect(session.turnCount).toBe(1);
    expect(session.assistantTurns).toBe(1);
    expect(session.model).toBe("claude-sonnet-4-5");
    expect(session.usage).toEqual({
      input: 100,
      output: 50,
      cacheWrite: 10,
      cacheRead: 5,
      thinking: 0,
    });
    expect(session.toolHistogram).toEqual({ Bash: 1 });
    expect(session.lastStopReason).toBe("tool_use");
    expect(turns).toHaveLength(2);
    expect(turns[1]!.toolUses).toEqual(["Bash"]);
  });

  it("parses modern parentUuid-first lines with nested type markers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ccpulse-"));
    const path = writeJsonl(dir, "s2.jsonl", modernLines);
    const { session, turns } = await parseSessionFile(path, "proj", "s2");
    expect(session.firstPrompt).toBe("modern prompt");
    expect(session.turnCount).toBe(1);
    expect(session.assistantTurns).toBe(1);
    expect(session.model).toBe("claude-opus-4-1");
    expect(session.usage.input).toBe(200);
    expect(session.usage.output).toBe(80);
    expect(session.usage.cacheRead).toBe(20);
    expect(turns[1]!.text).toBe("done");
  });

  it("skips bulky api-request blobs without parsing them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ccpulse-"));
    const blob = { type: "api-request-blob", hash: "x", message: { content: "y".repeat(1000) } };
    const path = writeJsonl(dir, "s3.jsonl", [blob, ...modernLines]);
    const { session } = await parseSessionFile(path, "proj", "s3");
    expect(session.turnCount).toBe(1);
    expect(session.assistantTurns).toBe(1);
  });

  it("dedupes usage by message id", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ccpulse-"));
    const dup = {
      parentUuid: "p3",
      type: "assistant",
      sessionId: "s4",
      timestamp: "2026-02-01T00:00:10Z",
      message: {
        id: "same",
        model: "claude-sonnet-4-5",
        usage: { input_tokens: 10, output_tokens: 5 },
        content: [],
      },
    };
    const path = writeJsonl(dir, "s4.jsonl", [dup, dup]);
    const { session } = await parseSessionFile(path, "proj", "s4");
    expect(session.usage.input).toBe(10);
    expect(session.usage.output).toBe(5);
  });
});