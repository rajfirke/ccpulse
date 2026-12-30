import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function writeJsonl(dir: string, name: string, lines: object[]): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return path;
}

/** Legacy format: "type" first. */
export const legacyLines = [
  { type: "ai-title", aiTitle: "Legacy session", sessionId: "s1" },
  { type: "user", cwd: "/tmp/proj", sessionId: "s1", timestamp: "2026-01-01T00:00:00Z", message: { role: "user", content: "hello world" } },
  {
    type: "assistant",
    cwd: "/tmp/proj",
    sessionId: "s1",
    timestamp: "2026-01-01T00:00:05Z",
    message: {
      id: "m1",
      model: "claude-sonnet-4-5",
      stop_reason: "tool_use",
      usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 10, cache_read_input_tokens: 5 },
      content: [
        { type: "text", text: "working on it" },
        { type: "tool_use", name: "Bash" },
      ],
    },
  },
];

/** Current format: metadata keys before "type"; nested content may contain type markers. */
export const modernLines = [
  { parentUuid: "p1", isSidechain: false, type: "user", cwd: "/tmp/proj", sessionId: "s2", timestamp: "2026-02-01T00:00:00Z", message: { role: "user", content: [{ type: "text", text: "modern prompt" }] } },
  {
    parentUuid: "p2",
    isSidechain: false,
    message: {
      id: "m2",
      model: "claude-opus-4-1",
      stop_reason: "end_turn",
      usage: { input_tokens: 200, output_tokens: 80, cache_read_input_tokens: 20 },
      content: [{ type: "text", text: "done" }],
    },
    type: "assistant",
    cwd: "/tmp/proj",
    sessionId: "s2",
    timestamp: "2026-02-01T00:00:10Z",
  },
];