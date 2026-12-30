#!/usr/bin/env node
import pc from "picocolors";
import {
  cmdConfig,
  cmdHook,
  cmdHooks,
  cmdResume,
  cmdSearch,
  cmdServe,
  cmdSessions,
  cmdShow,
  cmdStats,
  cmdStatus,
  cmdTop,
  cmdWatch,
  cmdAgents,
  cmdPrompts,
} from "./commands.js";

const HELP = `${pc.bold(pc.cyan("ccpulse"))} — workspace-first Claude Code session monitor

${pc.bold("Usage:")} ccpulse [command] [options]

${pc.bold("Commands:")}
  status                 Workspace tree with live sessions (default)
  sessions, ls           Session table (--all, --json, --workspace <q>)
  show <id>              Session detail + recent turns (--turns N)
  agents <id>            Agents fanned out by a session, with per-agent stats (--json)
  prompts <id>           Every prompt you typed in a session, in full (--json)
  stats                  Per-workspace usage & cost (--days N)
  search <query>         Full-text search across all transcripts
  top                    Live view of running sessions
  watch                  Notify when sessions finish or need input (--no-notify)
  resume <id>            Open Terminal at the session's cwd and resume it (--print to only show the command)
  serve                  Start the local web UI (--port N, default 7878)
  hooks install|uninstall  Add/remove precision hooks in ~/.claude/settings.json (--dry-run to preview)
  config                 Show config (--add-root, --remove-root, --add-workspace)

${pc.bold("Options:")}
  --json  --all  --workspace <q>  --days N  --turns N  --port N  --print  --dry-run  -h, --help

${pc.dim("Data: ~/.claude (read-only) · Index: ~/.cache/ccpulse · Config: ~/.config/ccpulse")}`;

interface Parsed {
  cmd: string;
  args: string[];
  flags: Record<string, string | boolean>;
}

function parse(argv: string[]): Parsed {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "-h" || tok === "--help") {
      flags.help = true;
    } else if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(tok);
    }
  }
  const [cmd = "", ...args] = positional;
  return { cmd, args, flags };
}

async function main(): Promise<void> {
  const { cmd, args, flags } = parse(process.argv.slice(2));
  if (flags.help) {
    console.log(HELP);
    return;
  }
  switch (cmd) {
    case "":
    case "status":
      return cmdStatus(flags);
    case "sessions":
    case "ls":
      return cmdSessions(flags);
    case "show":
      return cmdShow(args[0], flags);
    case "stats":
      return cmdStats(flags);
    case "search":
      return cmdSearch(args);
    case "top":
      return cmdTop();
    case "watch":
      return cmdWatch(flags);
    case "agents":
      return cmdAgents(args[0], flags);
    case "prompts":
      return cmdPrompts(args[0], flags);
    case "resume":
      return cmdResume(args[0], flags);
    case "serve":
      return cmdServe(flags);
    case "hooks":
      return cmdHooks(args[0], flags);
    case "hook":
      return cmdHook(args[0]);
    case "config":
      return cmdConfig(flags);
    case "help":
      console.log(HELP);
      return;
    default:
      console.error(`unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error(pc.red("error:"), err instanceof Error ? err.message : String(err));
  process.exit(1);
});