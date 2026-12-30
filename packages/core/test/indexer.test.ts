import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Indexer } from "../src/indexer.js";
import { legacyLines, modernLines, writeJsonl } from "./fixtures.js";

function setup() {
  const base = mkdtempSync(join(tmpdir(), "ccpulse-idx-"));
  const projects = join(base, "projects");
  const dbPath = join(base, "index.db");
  return { base, projects, dbPath };
}

describe("Indexer", () => {
  it("indexes sessions incrementally and searches them", async () => {
    const { projects, dbPath } = setup();
    writeJsonl(join(projects, "-tmp-proj"), "s1.jsonl", legacyLines);
    writeJsonl(join(projects, "-tmp-proj"), "s2.jsonl", modernLines);

    const idx = new Indexer({ dbPath });
    const first = await idx.indexAll(projects);
    expect(first.reindexed).toBe(2);
    expect(idx.listSessions()).toHaveLength(2);

    const second = await idx.indexAll(projects);
    expect(second.reindexed).toBe(0);

    const hits = idx.search("modern prompt");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.sessionId).toBe("s2");
    idx.close();
  });

  it("aggregates subagent usage into the parent session", async () => {
    const { projects, dbPath } = setup();
    writeJsonl(join(projects, "-tmp-proj"), "parent.jsonl", legacyLines);
    const subDir = join(projects, "-tmp-proj", "parent", "subagents");
    mkdirSync(subDir, { recursive: true });
    writeJsonl(subDir, "agent-x.jsonl", modernLines);

    const idx = new Indexer({ dbPath });
    await idx.indexAll(projects);
    const sessions = idx.listSessions();
    expect(sessions).toHaveLength(1);
    const s = sessions[0]!;
    expect(s.id).toBe("s1"); // from legacy content sessionId
    // Prompts are the user's own: the subagent's brief is not counted as a prompt.
    expect(s.turnCount).toBe(1);
    expect(s.assistantTurns).toBe(2);
    expect(s.usage.input).toBe(300);
    expect(s.usage.output).toBe(130);
    expect(s.agentCount).toBe(1);

    const agents = idx.getSubagents("s1");
    expect(agents).toHaveLength(1);
    expect(agents[0]!.agentId).toBe("agent-x");
    expect(agents[0]!.prompt).toBe("modern prompt");
    expect(agents[0]!.usage.input).toBe(200);
    idx.close();
  });

  it("removes sessions whose transcript disappears", async () => {
    const { projects, dbPath } = setup();
    const path = writeJsonl(join(projects, "-tmp-proj"), "gone.jsonl", legacyLines);
    const idx = new Indexer({ dbPath });
    await idx.indexAll(projects);
    expect(idx.listSessions()).toHaveLength(1);
    const { rmSync } = await import("node:fs");
    rmSync(path);
    const stats = await idx.indexAll(projects);
    expect(stats.removed).toBe(1);
    expect(idx.listSessions()).toHaveLength(0);
    idx.close();
  });
});