import pc from "picocolors";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  agentStats,
  buildSummaries,
  claudePaths,
  totalTokens as usageTotal,
  type Indexer,
  type Session,
  configFilePath,
  groupByWorkspace,
  hookEventsPath,
  installHooks,
  loadConfig,
  makeLastWrite,
  readLiveSessions,
  saveConfig,
  sessionIdFromTranscriptPath,
  shellQuote,
  uninstallHooks,
  Watcher,
  type SessionState,
  type SessionSummary,
} from "@ccpulse/core";
import { getCtx } from "./context.js";
import {
  dim,
  formatAgo,
  formatCost,
  formatDuration,
  formatTokens,
  shortModel,
  stateDot,
  stateLabel,
  table,
  title,
  truncate,
} from "./render.js";

export function shortPath(p: string): string {
  const home = homedir();
  return p.startsWith(home) ? "~" + p.slice(home.length) : p;
}

function sessionTitle(s: { live?: { name?: string } | null; title: string | null; firstPrompt: string | null; id: string }): string {
  return s.live?.name || s.title || s.firstPrompt || s.id.slice(0, 8);
}

function totalTokens(s: SessionSummary): number {
  return s.usage.input + s.usage.output + s.usage.cacheWrite + s.usage.cacheRead;
}

const RANK: Record<SessionState, number> = { "needs-input": 0, busy: 1, idle: 2, unknown: 3, ended: 4 };

function sortSummaries(a: SessionSummary, b: SessionSummary): number {
  if (RANK[a.state] !== RANK[b.state]) return RANK[a.state] - RANK[b.state];
  return (b.lastTs ?? 0) - (a.lastTs ?? 0);
}

function padName(name: string): string {
  const w = 48;
  return name.length >= w ? name : name + " ".repeat(w - name.length);
}

// ---------------------------------------------------------------- status

export async function cmdStatus(flags: Record<string, string | boolean>): Promise<void> {
  const { indexer, resolver } = await getCtx();
  const summaries = buildSummaries(indexer, resolver);
  const live = summaries.filter((s) => s.state !== "ended");
  const waiting = summaries.filter((s) => s.state === "needs-input").length;
  const groups = groupByWorkspace(summaries, (s) => s.cwd, resolver);

  const entries = [...groups.entries()].sort(([, a], [, b]) => {
    const aLive = a.filter((s) => s.state !== "ended").length;
    const bLive = b.filter((s) => s.state !== "ended").length;
    if (aLive !== bLive) return bLive - aLive;
    const aLast = Math.max(...a.map((s) => s.lastTs ?? 0));
    const bLast = Math.max(...b.map((s) => s.lastTs ?? 0));
    return bLast - aLast;
  });

  const priced = summaries.filter((s) => s.costUsd !== null);
  const knownCost = priced.reduce((acc, s) => acc + (s.costUsd ?? 0), 0);
  const costPart = priced.length
    ? `${formatCost(knownCost)} ${dim("total (known pricing)")}`
    : dim("cost n/a — no priced models");
  const waitPart = waiting ? ` · ${pc.magenta(`${waiting} need input`)}` : "";
  console.log(
    `${title("ccpulse")} ${dim("·")} ${pc.green(`${live.length} live`)}${waitPart} ${dim("·")} ${summaries.length} sessions ${dim("·")} ${costPart}`,
  );
  console.log();

  const showAll = flags.all === true;
  const now = Date.now();

  for (const [ws, items] of entries) {
    items.sort(sortSummaries);
    const liveItems = items.filter((s) => s.state !== "ended");
    const recent = items.filter(
      (s) => s.state === "ended" && (showAll || (s.lastTs && now - s.lastTs < 7 * 86_400_000)),
    );
    const shown = showAll ? items : [...liveItems, ...recent.slice(0, Math.max(3 - liveItems.length, 1))];
    const hidden = items.length - shown.length;

    console.log(
      `${pc.bold(ws.name)} ${dim(shortPath(ws.path))} ${dim(`(${items.length} session${items.length === 1 ? "" : "s"})`)}`,
    );
    for (const s of shown) {
      const dot = stateDot(s.state);
      const name = truncate(sessionTitle(s).replace(/\s+/g, " "), 46);
      const meta = [
        s.state === "needs-input" ? pc.magenta("needs input") : null,
        shortModel(s.model),
        s.gitBranch && s.gitBranch !== "HEAD" ? s.gitBranch : null,
        `${s.turnCount}t`,
        formatTokens(totalTokens(s)),
        formatCost(s.costUsd),
        s.state !== "ended" && s.live?.startedAt ? formatDuration(now - s.live.startedAt) : formatAgo(s.lastTs),
      ]
        .filter(Boolean)
        .join(dim(" · "));
      console.log(`  ${dot} ${padName(name)}  ${dim(meta)}`);
    }
    if (hidden > 0 && !showAll) console.log(dim(`    +${hidden} older — ccpulse sessions --all`));
    console.log();
  }
}

// ---------------------------------------------------------------- sessions

export async function cmdSessions(flags: Record<string, string | boolean>): Promise<void> {
  const { indexer, resolver } = await getCtx();
  let summaries = buildSummaries(indexer, resolver);
  const wsFilter = typeof flags.workspace === "string" ? flags.workspace.toLowerCase() : null;
  if (wsFilter) {
    summaries = summaries.filter(
      (s) => s.workspace.name.toLowerCase().includes(wsFilter) || s.workspace.path.toLowerCase().includes(wsFilter),
    );
  }
  summaries.sort((a, b) => (b.lastTs ?? 0) - (a.lastTs ?? 0));
  const total = summaries.length;
  if (flags.all !== true) summaries = summaries.slice(0, 25);

  if (flags.json === true) {
    console.log(
      JSON.stringify(
        summaries.map((s) => ({
          id: s.id,
          state: s.state,
          title: sessionTitle(s),
          workspace: s.workspace.name,
          workspacePath: s.workspace.path,
          cwd: s.cwd,
          model: s.model,
          provider: s.provider,
          gitBranch: s.gitBranch,
          turns: s.turnCount,
          tokens: s.usage,
          costUsd: s.costUsd,
          firstTs: s.firstTs,
          lastTs: s.lastTs,
        })),
        null,
        2,
      ),
    );
    return;
  }

  const rows = summaries.map((s) => [
    `${stateDot(s.state)} ${stateLabel(s.state)}`,
    truncate(sessionTitle(s).replace(/\s+/g, " "), 42),
    s.workspace.name,
    shortModel(s.model),
    String(s.turnCount),
    formatTokens(totalTokens(s)),
    formatCost(s.costUsd),
    s.state !== "ended" ? pc.green("live") : formatAgo(s.lastTs),
  ]);
  console.log(
    table(rows, {
      header: ["STATE", "TITLE", "WORKSPACE", "MODEL", "TURNS", "TOKENS", "COST", "UPDATED"],
      align: ["l", "l", "l", "l", "r", "r", "r", "l"],
    }),
  );
  if (total > summaries.length) console.log(dim(`\nshowing ${summaries.length} of ${total} — use --all`));
}

// ---------------------------------------------------------------- show

export async function cmdShow(idArg: string | undefined, flags: Record<string, string | boolean>): Promise<void> {
  if (!idArg) {
    console.error("usage: ccpulse show <session-id-prefix> [--turns N]");
    process.exitCode = 1;
    return;
  }
  const { indexer, resolver } = await getCtx();
  const matches = indexer.listSessions().filter((s) => s.id.startsWith(idArg));
  if (!matches.length) {
    console.error(`no session matching "${idArg}"`);
    process.exitCode = 1;
    return;
  }
  if (matches.length > 1) {
    console.error(`${matches.length} sessions match "${idArg}":`);
    for (const m of matches.slice(0, 10)) console.error(`  ${m.id}  ${m.title ?? m.firstPrompt ?? ""}`);
    process.exitCode = 1;
    return;
  }
  const s = matches[0]!;
  const ws = resolver.resolve(s.cwd ?? "/");
  const live = readLiveSessions(makeLastWrite(indexer)).find((l) => l.sessionId === s.id);
  const state: SessionState = live ? live.state : "ended";

  console.log(title(sessionTitle({ ...s, live: live ?? null })));
  console.log(dim("─".repeat(60)));
  const kv = (k: string, v: string) => console.log(`${dim(k.padEnd(12))} ${v}`);
  kv("id", s.id);
  kv("state", `${stateDot(state)} ${stateLabel(state)}`);
  kv("workspace", `${ws.name} ${dim(`(${ws.kind})`)}`);
  kv("cwd", shortPath(s.cwd ?? "—"));
  kv("model", `${s.model ?? "—"} ${dim(s.provider ? `via ${s.provider}` : "")}`);
  kv("branch", s.gitBranch ?? "—");
  kv("version", s.version ?? "—");
  kv("turns", `${s.turnCount} user / ${s.assistantTurns} assistant · ${s.toolCalls} tool calls`);
  kv(
    "tokens",
    `in ${formatTokens(s.usage.input)} · out ${formatTokens(s.usage.output)} · cache-w ${formatTokens(s.usage.cacheWrite)} · cache-r ${formatTokens(s.usage.cacheRead)} · think ${formatTokens(s.usage.thinking)}`,
  );
  kv("agents", s.agentCount ? `${s.agentCount} fanned out (see: ccpulse agents ${s.id.slice(0, 8)})` : "none");
  kv("cost", formatCost(s.costUsd));
  for (const m of s.models) {
    kv("  model", `${m.model} · ${m.messages} msgs · ${formatTokens(usageTotal(m.usage))} tokens · ${formatCost(m.costUsd)}`);
  }
  kv("active", `${formatAgo(s.firstTs)} → ${formatAgo(s.lastTs)}`);
  const topTools = Object.entries(s.toolHistogram)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k, v]) => `${k}×${v}`)
    .join("  ");
  if (topTools) kv("tools", topTools);

  const n = typeof flags.turns === "string" ? Number.parseInt(flags.turns, 10) : 8;
  const turns = indexer.getTurns(s.id).slice(-n);
  console.log();
  console.log(dim(`last ${turns.length} turns:`));
  for (const t of turns) {
    const who = t.role === "user" ? pc.cyan("you") : pc.green("claude");
    const when = t.ts ? new Date(t.ts).toLocaleTimeString() : "";
    const tools = t.toolUses.length ? dim(` [${t.toolUses.join(", ")}]`) : "";
    const text = t.text ? truncate(t.text.replace(/\s+/g, " "), 220) : dim("(no text)");
    console.log(`  ${dim(when)} ${who}${tools}`);
    console.log(`    ${text}`);
  }
}

// ---------------------------------------------------------------- stats

export async function cmdStats(flags: Record<string, string | boolean>): Promise<void> {
  const { indexer, resolver } = await getCtx();
  const days = typeof flags.days === "string" ? Number.parseInt(flags.days, 10) : 30;
  const since = Date.now() - days * 86_400_000;
  const summaries = buildSummaries(indexer, resolver).filter((s) => (s.lastTs ?? 0) >= since);
  const groups = groupByWorkspace(summaries, (s) => s.cwd, resolver);

  const rows: string[][] = [];
  let tCost = 0;
  let tTok = 0;
  for (const [ws, items] of [...groups.entries()].sort(
    (a, b) => b[1].reduce((x, s) => x + totalTokens(s), 0) - a[1].reduce((x, s) => x + totalTokens(s), 0),
  )) {
    const tok = items.reduce((x, s) => x + totalTokens(s), 0);
    const cost = items.reduce((x, s) => x + (s.costUsd ?? 0), 0);
    const unknown = items.filter((s) => s.costUsd === null).length;
    tCost += cost;
    tTok += tok;
    rows.push([
      ws.name,
      String(items.length),
      String(items.reduce((x, s) => x + s.turnCount, 0)),
      formatTokens(items.reduce((x, s) => x + s.usage.input, 0)),
      formatTokens(items.reduce((x, s) => x + s.usage.output, 0)),
      formatTokens(items.reduce((x, s) => x + s.usage.cacheRead, 0)),
      (unknown === items.length ? dim("n/a") : formatCost(cost)) + (unknown && unknown < items.length ? pc.dim(` (+${unknown} n/a)`) : ""),
    ]);
  }
  console.log(title(`usage by workspace — last ${days}d`));
  console.log();
  console.log(
    table(rows, {
      header: ["WORKSPACE", "SESSIONS", "TURNS", "IN", "OUT", "CACHE-R", "COST"],
      align: ["l", "r", "r", "r", "r", "r", "r"],
    }),
  );
  console.log();
  const anyPriced = summaries.some((s) => s.costUsd !== null);
  console.log(
    `${dim("total:")} ${formatTokens(tTok)} tokens · ${anyPriced ? `${formatCost(tCost)} ${dim("(priced models only)")}` : dim("cost n/a — no priced models")}`,
  );

  const activity = indexer.dailyActivity(since);
  if (activity.length) {
    const max = Math.max(...activity.map((a) => a.turns), 1);
    const blocks = " ▂▃▄▅▆▇█";
    const spark = activity
      .map((a) => blocks[Math.min(blocks.length - 1, Math.floor((a.turns / max) * (blocks.length - 1)))])
      .join("");
    console.log();
    console.log(`${dim("daily prompts:")} ${pc.cyan(spark)} ${dim(`(${activity.length}d)`)}`);
  }
}

// ---------------------------------------------------------------- search

export async function cmdSearch(query: string[]): Promise<void> {
  const q = query.join(" ").trim();
  if (!q) {
    console.error("usage: ccpulse search <query>");
    process.exitCode = 1;
    return;
  }
  const { indexer, resolver } = await getCtx();
  const hits = indexer.search(q, 30);
  if (!hits.length) {
    console.log(dim("no matches"));
    return;
  }
  for (const h of hits) {
    const ws = h.cwd ? resolver.resolve(h.cwd) : null;
    console.log(
      `${pc.bold(h.title ?? h.sessionId.slice(0, 8))} ${dim(ws ? `· ${ws.name}` : "")} ${dim(`· ${h.sessionId.slice(0, 8)}`)}`,
    );
    console.log(`  ${h.snippet}`);
  }
}

// ---------------------------------------------------------------- top

export async function cmdTop(): Promise<void> {
  const { indexer, resolver } = await getCtx();
  const lastWrite = makeLastWrite(indexer);
  const watcher = new Watcher();
  let lastEvent = "";
  let timer: NodeJS.Timeout | null = null;

  const render = () => {
    const live = readLiveSessions(lastWrite)
      .map((l) => ({ ...l, ws: resolver.resolve(l.cwd) }))
      .sort((a, b) => RANK[a.state] - RANK[b.state]);
    const waiting = live.filter((l) => l.state === "needs-input").length;
    const lines: string[] = [];
    lines.push(
      `${title("ccpulse top")} ${dim("·")} ${pc.green(`${live.filter((l) => l.alive).length} live`)}${waiting ? ` ${dim("·")} ${pc.magenta(`${waiting} need input`)}` : ""} ${dim("· q to quit · updated " + new Date().toLocaleTimeString())}`,
    );
    lines.push("");
    if (!live.length) lines.push(dim("  no live sessions"));
    for (const l of live) {
      const dot = stateDot(l.state);
      const name = truncate((l.name ?? l.sessionId.slice(0, 8)).replace(/\s+/g, " "), 40);
      const meta = [
        l.state === "needs-input" ? pc.magenta("needs input") : null,
        l.ws.name,
        l.version ? `v${l.version}` : null,
        l.startedAt ? formatDuration(Date.now() - l.startedAt) : null,
      ]
        .filter(Boolean)
        .join(dim(" · "));
      lines.push(`  ${dot} ${padName(name)} ${dim(meta)}`);
    }
    if (lastEvent) {
      lines.push("");
      lines.push(dim(`  last activity: ${lastEvent}`));
    }
    process.stdout.write("\x1b[2J\x1b[H" + lines.join("\n") + "\n");
  };

  const cleanup = () => {
    watcher.stop();
    if (timer) clearInterval(timer);
    process.stdout.write("\x1b[?25h\x1b[?1049l");
    process.exit(0);
  };
  process.stdout.write("\x1b[?1049h\x1b[?25l"); // alt screen, hide cursor
  process.on("SIGINT", cleanup);

  const { stdin } = process;
  if (stdin.isTTY) {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", (d) => {
      const s = d.toString();
      if (s === "q" || s === "\u0003" || s === "\u001b") cleanup();
    });
  }

  watcher.on("registry", render);
  watcher.on("transcript", (p) => {
    lastEvent = `${sessionIdFromTranscriptPath(p).slice(0, 8)} · ${new Date().toLocaleTimeString()}`;
    render();
  });
  watcher.start();
  timer = setInterval(render, 1000);
  render();
}

// ---------------------------------------------------------------- watch

/** macOS notification. Text goes through argv, never through AppleScript source. */
function notifyMac(heading: string, message: string): void {
  const args = [
    "-e", "on run argv",
    "-e", "display notification (item 1 of argv) with title (item 2 of argv)",
    "-e", "end run",
    message,
    heading,
  ];
  spawn("osascript", args, { stdio: "ignore" }).on("error", () => {});
}

export async function cmdWatch(flags: Record<string, string | boolean>): Promise<void> {
  const { config, indexer, resolver } = await getCtx();
  const lastWrite = makeLastWrite(indexer);
  const notify = config.notifications && flags["no-notify"] !== true;
  const log = (msg: string) => console.log(`${dim(new Date().toLocaleTimeString())} ${msg}`);

  log(`${title("ccpulse watch")} ${dim("·")} notifications ${notify ? pc.green("on") : pc.yellow("off")} ${dim("· ctrl-c to stop")}`);

  const prev = new Map<string, SessionState>();
  for (const l of readLiveSessions(lastWrite)) prev.set(l.sessionId, l.state);

  setInterval(() => {
    const seen = new Set<string>();
    for (const l of readLiveSessions(lastWrite)) {
      seen.add(l.sessionId);
      const before = prev.get(l.sessionId);
      const name = l.name ?? l.sessionId.slice(0, 8);
      const ws = resolver.resolve(l.cwd).name;
      if (before !== l.state) {
        if (before === "busy" && l.state === "idle") {
          log(`${pc.green("finished")} ${name} ${dim(`· ${ws}`)}`);
          if (notify) notifyMac("ccpulse", `${name} finished · ${ws}`);
        } else if (l.state === "needs-input") {
          log(`${pc.magenta("needs input")} ${name} ${dim(`· ${ws}`)}`);
          if (notify) notifyMac("ccpulse — needs input", `${name} · ${ws}`);
        }
      }
      prev.set(l.sessionId, l.state);
    }
    for (const id of [...prev.keys()]) if (!seen.has(id)) prev.delete(id);
  }, 2000);

  // Detail log: the prompt text Claude Code gave us, for context in the terminal.
  const spool = hookEventsPath();
  let offset = existsSync(spool) ? statSync(spool).size : 0;
  setInterval(() => {
    if (!existsSync(spool)) return;
    const size = statSync(spool).size;
    if (size < offset) offset = 0;
    if (size === offset) return;
    const chunk = readFileSync(spool).subarray(offset).toString("utf8");
    offset = size;
    for (const line of chunk.split("\n")) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line) as { event?: string; payload?: { message?: string; notification_type?: string } };
        if (ev.event === "Notification" && ev.payload?.message) {
          log(dim(`  ${ev.payload.notification_type ?? "notification"}: ${ev.payload.message}`));
        }
      } catch {
        // skip malformed
      }
    }
  }, 1000);
}

// ---------------------------------------------------------------- agents & prompts

function matchSession(indexer: Indexer, idArg: string | undefined): Session | null {
  if (!idArg) {
    console.error("usage: ccpulse <command> <session-id-prefix>");
    process.exitCode = 1;
    return null;
  }
  const matches = indexer.listSessions().filter((s) => s.id.startsWith(idArg));
  if (matches.length !== 1) {
    console.error(matches.length ? `ambiguous id "${idArg}" (${matches.length} matches)` : `no session matching "${idArg}"`);
    process.exitCode = 1;
    return null;
  }
  return matches[0]!;
}

export async function cmdAgents(idArg: string | undefined, flags: Record<string, string | boolean>): Promise<void> {
  const { indexer } = await getCtx();
  const s = matchSession(indexer, idArg);
  if (!s) return;
  const agents = indexer.getSubagents(s.id);
  if (flags.json === true) {
    console.log(JSON.stringify(agents, null, 2));
    return;
  }
  console.log(title(`agents — ${sessionTitle(s)}`));
  console.log(dim("─".repeat(60)));
  if (!agents.length) {
    console.log(dim("no agents were launched in this session"));
    return;
  }
  const rows = agents.map((a) => {
    const dur = a.firstTs !== null && a.lastTs !== null ? formatDuration(a.lastTs - a.firstTs) : "—";
    const status =
      a.finished === true ? pc.green("finished") : a.finished === false ? pc.yellow("did not finish") : dim("unknown");
    return [
      a.agentType ?? "agent",
      truncate((a.description ?? "—").replace(/\s+/g, " "), 40),
      shortModel(a.model),
      String(a.turns),
      String(a.toolCalls),
      formatTokens(usageTotal(a.usage)),
      formatCost(a.costUsd),
      dur,
      status,
    ];
  });
  console.log(
    table(rows, {
      header: ["AGENT", "DESCRIPTION", "MODEL", "TURNS", "TOOLS", "TOKENS", "COST", "RUN", "STATUS"],
      align: ["l", "l", "l", "r", "r", "r", "r", "r", "l"],
    }),
  );
  const st = agentStats(agents);
  console.log();
  console.log(
    `${dim("total:")} ${st.finished} of ${st.count} finished · ${formatTokens(st.totalTokens)} tokens · ${st.pricedCount ? formatCost(st.costUsd) : "cost n/a"}`,
  );
}

export async function cmdPrompts(idArg: string | undefined, flags: Record<string, string | boolean>): Promise<void> {
  const { indexer } = await getCtx();
  const s = matchSession(indexer, idArg);
  if (!s) return;
  const prompts = indexer.getPrompts(s.id);
  if (flags.json === true) {
    console.log(JSON.stringify(prompts, null, 2));
    return;
  }
  console.log(title(`prompts — ${sessionTitle(s)} (${prompts.length})`));
  console.log(dim("─".repeat(60)));
  if (!prompts.length) {
    console.log(dim("no prompts were recorded for this session"));
    return;
  }
  prompts.forEach((p, i) => {
    const when = p.ts ? new Date(p.ts).toLocaleString() : "";
    const tag = p.kind === "command" ? pc.magenta(" command") : "";
    console.log(`${dim(String(i + 1).padStart(4) + ".")} ${dim(when)}${tag}`);
    for (const line of p.text.split("\n")) console.log(`     ${line}`);
    console.log();
  });
}

// ---------------------------------------------------------------- resume

export async function cmdResume(idArg: string | undefined, flags: Record<string, string | boolean>): Promise<void> {
  if (!idArg) {
    console.error("usage: ccpulse resume <session-id-prefix> [--print]");
    process.exitCode = 1;
    return;
  }
  const { indexer } = await getCtx();
  const matches = indexer.listSessions().filter((s) => s.id.startsWith(idArg));
  if (matches.length !== 1) {
    console.error(matches.length ? `ambiguous id "${idArg}"` : `no session "${idArg}"`);
    process.exitCode = 1;
    return;
  }
  const s = matches[0]!;
  if (!s.cwd) {
    console.error("session has no cwd recorded");
    process.exitCode = 1;
    return;
  }
  if (!/^[0-9a-f-]{8,64}$/i.test(s.id)) {
    console.error("refusing to resume: session id is not a plain UUID");
    process.exitCode = 1;
    return;
  }
  const command = `cd ${shellQuote(s.cwd)} && claude --resume ${s.id}`;
  if (flags.print === true) {
    console.log(command);
    return;
  }
  const args = [
    "-e", "on run argv",
    "-e", 'tell application "Terminal" to activate',
    "-e", 'tell application "Terminal" to do script (item 1 of argv)',
    "-e", "end run",
    command,
  ];
  const child = spawn("osascript", args, { stdio: "inherit" });
  child.on("exit", (code) => {
    if (code !== 0) console.error(dim(`osascript exited ${code}; run manually: ${command}`));
  });
}

// ---------------------------------------------------------------- serve

export async function cmdServe(flags: Record<string, string | boolean>): Promise<void> {
  const { config } = await getCtx();
  const port = typeof flags.port === "string" ? Number.parseInt(flags.port, 10) : config.port;
  const { startServer } = await import("@ccpulse/server");
  await startServer({ port });
}

// ---------------------------------------------------------------- config

export async function cmdConfig(flags: Record<string, string | boolean>): Promise<void> {
  const cfg = loadConfig();
  let changed = false;
  if (typeof flags["add-root"] === "string") {
    cfg.workspaceRoots.push(flags["add-root"]);
    changed = true;
  }
  if (typeof flags["remove-root"] === "string") {
    cfg.workspaceRoots = cfg.workspaceRoots.filter((r) => r !== flags["remove-root"]);
    changed = true;
  }
  if (typeof flags["add-workspace"] === "string") {
    cfg.codeWorkspaces.push(flags["add-workspace"]);
    changed = true;
  }
  if (changed) {
    saveConfig(cfg);
    console.log(pc.green("saved"), dim(configFilePath()));
  }
  console.log(JSON.stringify(cfg, null, 2));
}

// ---------------------------------------------------------------- hooks

export async function cmdHooks(sub: string | undefined, flags: Record<string, string | boolean>): Promise<void> {
  const settingsPath = join(claudePaths().root, "settings.json");
  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
    } catch {
      console.error(pc.red("could not parse"), settingsPath, "— not changed");
      process.exitCode = 1;
      return;
    }
  }

  let next: Record<string, unknown>;
  let summary: string;
  if (sub === "install") {
    const r = installHooks(settings, process.execPath, fileURLToPath(import.meta.url));
    next = r.settings;
    summary = `installed ${r.added.length} hooks (${r.added.join(", ")})`;
  } else if (sub === "uninstall") {
    const r = uninstallHooks(settings);
    next = r.settings;
    summary = `removed ${r.removed} ccpulse hook entr${r.removed === 1 ? "y" : "ies"}`;
  } else {
    console.error("usage: ccpulse hooks install|uninstall [--dry-run]");
    process.exitCode = 1;
    return;
  }

  if (flags["dry-run"] === true) {
    console.log(JSON.stringify(next.hooks ?? {}, null, 2));
    console.error(dim(`dry run — ${settingsPath} not changed`));
    return;
  }
  mkdirSync(dirname(settingsPath), { recursive: true });
  let backup = "none (no settings.json existed)";
  if (existsSync(settingsPath)) {
    const dir = join(claudePaths().config, "backups");
    mkdirSync(dir, { recursive: true });
    backup = join(dir, `settings-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    copyFileSync(settingsPath, backup);
  }
  writeAtomic(settingsPath, JSON.stringify(next, null, 2) + "\n");
  console.log(pc.green(summary), dim(settingsPath));
  console.log(dim(`backup → ${backup}`));
  if (sub === "install") console.log(dim(`events → ${hookEventsPath()}`));
}

/** Write via temp file + rename, keeping the original mode, so readers never see a partial file. */
function writeAtomic(path: string, content: string): void {
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o644;
  const tmp = `${path}.ccpulse-tmp-${process.pid}`;
  writeFileSync(tmp, content, { mode });
  renameSync(tmp, path);
}

/** Internal: invoked by Claude Code hooks. Reads the event JSON on stdin, appends to the spool. */
export async function cmdHook(event: string | undefined): Promise<void> {
  try {
    await recordHookEvent(event);
  } catch {
    // A hook must never fail loudly: Claude Code would show the error in the session.
  }
}

async function recordHookEvent(event: string | undefined): Promise<void> {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(input) as Record<string, unknown>;
  } catch {
    // keep empty payload; still record that the event happened
  }
  const path = hookEventsPath();
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(
    path,
    JSON.stringify({ ts: Date.now(), event: event ?? payload.hook_event_name ?? "unknown", payload }) + "\n",
  );
  rotateIfLarge(path);
}

function rotateIfLarge(path: string, maxBytes = 2_000_000, keep = 500): void {
  try {
    if (statSync(path).size <= maxBytes) return;
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).slice(-keep);
    const tmp = path + ".tmp";
    writeFileSync(tmp, lines.join("\n") + "\n");
    renameSync(tmp, path);
  } catch {
    // best effort
  }
}
