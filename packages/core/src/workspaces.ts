import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { CcpulseConfig, Workspace } from "./types.js";

export function slugify(p: string): string {
  return p
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Find the git working-tree root for a path, collapsing worktrees:
 * a ".git" file containing "gitdir: /main/.git/worktrees/x" resolves to /main.
 */
export function findGitToplevel(start: string): string | null {
  let dir = resolve(start);
  // walk up; stop at filesystem root
  for (;;) {
    const dotgit = join(dir, ".git");
    if (existsSync(dotgit)) {
      if (isDir(dotgit)) return dir;
      try {
        const content = readFileSync(dotgit, "utf8").trim();
        const m = content.match(/^gitdir:\s*(.+)$/m);
        if (m && m[1]) {
          const gitdir = m[1].trim();
          const wt = gitdir.match(/^(.*)[/\\]\.git[/\\]worktrees[/\\][^/\\]+$/);
          if (wt && wt[1]) return wt[1];
          return dirname(gitdir);
        }
      } catch {
        // unreadable .git file — treat dir as toplevel
      }
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

interface CodeWorkspaceFile {
  path: string; // the .code-workspace file
  folders: string[];
}

function loadCodeWorkspaces(paths: string[]): CodeWorkspaceFile[] {
  const out: CodeWorkspaceFile[] = [];
  for (const p of paths) {
    try {
      const abs = resolve(p);
      const json = JSON.parse(readFileSync(abs, "utf8")) as {
        folders?: { path?: string }[];
      };
      const base = dirname(abs);
      const folders = (json.folders ?? [])
        .map((f) => (typeof f.path === "string" ? resolve(base, f.path) : null))
        .filter((f): f is string => f !== null);
      out.push({ path: abs, folders });
    } catch {
      // skip missing/malformed
    }
  }
  return out;
}

function isUnder(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export class WorkspaceResolver {
  private roots: string[];
  private codeWorkspaces: CodeWorkspaceFile[];
  private cache = new Map<string, Workspace>();
  private gitCache = new Map<string, string | null>();

  constructor(config: CcpulseConfig) {
    this.roots = config.workspaceRoots.map((r) => resolve(r));
    this.codeWorkspaces = loadCodeWorkspaces(config.codeWorkspaces);
  }

  private gitToplevel(cwd: string): string | null {
    const key = cwd;
    if (this.gitCache.has(key)) return this.gitCache.get(key)!;
    const top = findGitToplevel(cwd);
    this.gitCache.set(key, top);
    return top;
  }

  resolve(cwd: string): Workspace {
    const abs = resolve(cwd);
    const cached = this.cache.get(abs);
    if (cached) return cached;

    let ws: Workspace | null = null;

    // 1. Explicit .code-workspace membership wins.
    for (const cw of this.codeWorkspaces) {
      if (cw.folders.some((f) => isUnder(f, abs))) {
        ws = {
          id: slugify(cw.path),
          name: basename(cw.path).replace(/\.code-workspace$/, ""),
          path: cw.path,
          kind: "code-workspace",
          folders: cw.folders,
        };
        break;
      }
    }

    // 2. Configured roots: first path segment under the root.
    if (!ws) {
      for (const root of this.roots) {
        if (!isUnder(root, abs)) continue;
        const rel = relative(root, abs);
        const first = rel.split(/[\\/]/)[0];
        if (!first) {
          ws = { id: slugify(root), name: basename(root), path: root, kind: "root" };
          break;
        }
        const firstPath = join(root, first);
        // Collapse git worktrees/subrepos under this root to the repo toplevel.
        const top = this.gitToplevel(abs);
        if (top && isUnder(root, top) && top !== firstPath) {
          ws = { id: slugify(top), name: basename(top), path: top, kind: "git" };
        } else {
          ws = { id: slugify(firstPath), name: first, path: firstPath, kind: "root" };
        }
        break;
      }
    }

    // 3. Git toplevel anywhere else.
    if (!ws) {
      const top = this.gitToplevel(abs);
      if (top) {
        ws = { id: slugify(top), name: basename(top), path: top, kind: "git" };
      }
    }

    // 4. Fallback: the cwd itself.
    if (!ws) {
      ws = { id: slugify(abs), name: basename(abs) || abs, path: abs, kind: "folder" };
    }

    this.cache.set(abs, ws);
    return ws;
  }
}

/** Group items by resolved workspace, preserving first-seen order. */
export function groupByWorkspace<T>(
  items: T[],
  cwdOf: (item: T) => string | null,
  resolver: WorkspaceResolver,
): Map<Workspace, T[]> {
  const map = new Map<string, { ws: Workspace; items: T[] }>();
  for (const item of items) {
    const cwd = cwdOf(item);
    const ws = cwd ? resolver.resolve(cwd) : { id: "unknown", name: "unknown", path: "", kind: "folder" as const };
    const entry = map.get(ws.id);
    if (entry) entry.items.push(item);
    else map.set(ws.id, { ws, items: [item] });
  }
  const out = new Map<Workspace, T[]>();
  for (const { ws, items } of map.values()) out.set(ws, items);
  return out;
}