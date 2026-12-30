import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findGitToplevel, WorkspaceResolver } from "../src/workspaces.js";
import { DEFAULT_CONFIG, type CcpulseConfig } from "../src/types.js";

function cfg(partial: Partial<CcpulseConfig>): CcpulseConfig {
  return { ...DEFAULT_CONFIG, ...partial };
}

describe("findGitToplevel", () => {
  it("finds a normal repo root", () => {
    const root = mkdtempSync(join(tmpdir(), "ccpulse-git-"));
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "src", "deep"), { recursive: true });
    expect(findGitToplevel(join(root, "src", "deep"))).toBe(root);
  });

  it("collapses a worktree .git file to the main repo", () => {
    const base = mkdtempSync(join(tmpdir(), "ccpulse-wt-"));
    const main = join(base, "main");
    mkdirSync(join(main, ".git", "worktrees", "feat"), { recursive: true });
    const wt = join(base, "feat");
    mkdirSync(wt);
    writeFileSync(join(wt, ".git"), `gitdir: ${join(main, ".git", "worktrees", "feat")}\n`);
    expect(findGitToplevel(wt)).toBe(main);
  });
});

describe("WorkspaceResolver", () => {
  const base = mkdtempSync(join(tmpdir(), "ccpulse-ws-"));
  const docs = join(base, "Documents");
  mkdirSync(join(docs, "alpha"), { recursive: true });
  mkdirSync(join(docs, "beta"), { recursive: true });

  it("groups by first segment under a configured root", () => {
    const r = new WorkspaceResolver(cfg({ workspaceRoots: [docs] }));
    expect(r.resolve(join(docs, "alpha")).name).toBe("alpha");
    expect(r.resolve(join(docs, "alpha", "sub", "dir")).name).toBe("alpha");
    expect(r.resolve(join(docs, "beta")).name).toBe("beta");
  });

  it("collapses a worktree under the same root to the main repo", () => {
    const main = join(docs, "alpha");
    mkdirSync(join(main, ".git", "worktrees", "feat"), { recursive: true });
    const wt = join(docs, "alpha-feat");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${join(main, ".git", "worktrees", "feat")}\n`);
    const r = new WorkspaceResolver(cfg({ workspaceRoots: [docs] }));
    const ws = r.resolve(wt);
    expect(ws.name).toBe("alpha");
    expect(ws.kind).toBe("git");
  });

  it("prefers .code-workspace membership", () => {
    const cwFile = join(base, "team.code-workspace");
    const folderA = join(base, "folderA");
    mkdirSync(folderA, { recursive: true });
    writeFileSync(cwFile, JSON.stringify({ folders: [{ path: folderA }] }));
    const r = new WorkspaceResolver(cfg({ workspaceRoots: [docs], codeWorkspaces: [cwFile] }));
    const ws = r.resolve(folderA);
    expect(ws.kind).toBe("code-workspace");
    expect(ws.name).toBe("team");
  });

  it("falls back to folder for unknown paths", () => {
    const r = new WorkspaceResolver(cfg({ workspaceRoots: [docs] }));
    const ws = r.resolve("/somewhere/else/project");
    expect(ws.kind).toBe("folder");
    expect(ws.name).toBe("project");
  });
});