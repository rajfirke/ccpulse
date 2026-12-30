import { describe, expect, it } from "vitest";
import { classifyUserContent } from "../src/jsonl.js";

describe("classifyUserContent", () => {
  it("counts a typed string as a prompt, in full", () => {
    const long = "x".repeat(5000);
    expect(classifyUserContent(long, false)).toEqual({ kind: "prompt", text: long });
  });

  it("treats tool results as not-a-prompt even when they carry text", () => {
    const content = [
      { type: "tool_result", tool_use_id: "t1", content: "output" },
      { type: "text", text: "looks like text but is a tool loop" },
    ];
    expect(classifyUserContent(content, false).kind).toBe("other");
  });

  it("classifies slash commands separately from prompts", () => {
    const c = classifyUserContent("<command-name>/model</command-name>\n<command-message>model</command-message>", false);
    expect(c.kind).toBe("command");
  });

  it("ignores meta lines, injected reminders and empty content", () => {
    expect(classifyUserContent("real words", true).kind).toBe("other");
    expect(classifyUserContent("<system-reminder>context</system-reminder>", false).kind).toBe("other");
    expect(classifyUserContent("   ", false).kind).toBe("other");
    expect(classifyUserContent([{ type: "image", source: {} }], false).kind).toBe("other");
  });

  it("joins multiple text blocks from one user message", () => {
    const c = classifyUserContent([{ type: "text", text: "first" }, { type: "text", text: "second" }], false);
    expect(c).toEqual({ kind: "prompt", text: "first\nsecond" });
  });
});
