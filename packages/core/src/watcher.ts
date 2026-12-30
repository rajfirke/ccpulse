import { EventEmitter } from "node:events";
import { mkdirSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import { claudePaths, hookEventsPath } from "./paths.js";

export interface WatcherEvents {
  registry: []; // ~/.claude/sessions changed, or the hook spool changed
  transcript: [path: string]; // a session JSONL changed
}

/**
 * Watches the live registry, the hook spool, and the projects tree.
 * Events are debounced per key so a busy transcript doesn't flood listeners.
 */
export class Watcher extends EventEmitter<WatcherEvents> {
  private watchers: FSWatcher[] = [];
  private debounce = new Map<string, NodeJS.Timeout>();

  start(): void {
    const { sessions, projects } = claudePaths();
    const eventsPath = hookEventsPath();
    const eventsDir = dirname(eventsPath);
    try {
      mkdirSync(eventsDir, { recursive: true });
    } catch {
      // unwritable cache dir: spool watching simply won't fire
    }

    this.tryWatch(sessions, false, () => this.fire("registry", () => this.emit("registry")));
    this.tryWatch(eventsDir, false, (name) => {
      if (name === basename(eventsPath)) this.fire("registry", () => this.emit("registry"));
    });
    this.tryWatch(projects, true, (name) => {
      if (name.endsWith(".jsonl")) this.fire(`transcript:${name}`, () => this.emit("transcript", name));
    });
  }

  private tryWatch(path: string, recursive: boolean, onName: (name: string) => void): void {
    try {
      this.watchers.push(
        watch(path, { recursive }, (_event, filename) => onName(filename ? filename.toString() : "")),
      );
    } catch {
      // directory does not exist yet
    }
  }

  private fire(key: string, cb: () => void): void {
    const existing = this.debounce.get(key);
    if (existing) clearTimeout(existing);
    this.debounce.set(
      key,
      setTimeout(() => {
        this.debounce.delete(key);
        cb();
      }, 150),
    );
  }

  stop(): void {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    for (const t of this.debounce.values()) clearTimeout(t);
    this.debounce.clear();
  }
}

export function sessionIdFromTranscriptPath(path: string): string {
  return basename(path, ".jsonl");
}
