import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { shellQuote } from "../src/shell.js";

describe("shellQuote", () => {
  it("round-trips hostile paths through sh without executing them", () => {
    const value = `it's a "dir" with $(echo pwned) and \`ticks\` and spaces`;
    const out = execFileSync("sh", ["-c", `printf '%s' ${shellQuote(value)}`]).toString();
    expect(out).toBe(value);
  });
});
