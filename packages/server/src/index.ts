import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Indexer,
  Watcher,
  agentStats,
  buildSummaries,
  groupByWorkspace,
  loadConfig,
  makeLastWrite,
  mergedPricing,
  readLiveSessions,
  WorkspaceResolver,
  type SessionSummary,
} from "@ccpulse/core";

export interface ServerOptions {
  port: number;
  host?: string;
}

/** Built UI: dev layout (packages/ui/dist) first, then the packaged layout (server/ui). */
function findUiDist(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, "..", "..", "ui", "dist"), join(here, "..", "ui")];
  return candidates.find((c) => existsSync(join(c, "index.html"))) ?? null;
}

export async function startServer(opts: ServerOptions): Promise<void> {
  const host = opts.host ?? "127.0.0.1";
  const config = loadConfig();
  const indexer = new Indexer({ pricing: mergedPricing(config.pricingOverrides) });
  await indexer.indexAll();
  const resolver = new WorkspaceResolver(config);
  const lastWrite = makeLastWrite(indexer);

  const app = Fastify({ logger: false, bodyLimit: 1024 });

  // DNS-rebinding guard: a hostile web page can point its own domain at 127.0.0.1,
  // but the browser still sends that domain in Host. Only answer for localhost names.
  const allowedHosts = new Set([
    `127.0.0.1:${opts.port}`,
    `localhost:${opts.port}`,
    `${host}:${opts.port}`,
  ]);
  app.addHook("onRequest", async (req, reply) => {
    if (!allowedHosts.has(req.headers.host ?? "")) {
      return reply.code(403).send({ error: "host not allowed" });
    }
  });

  await app.register(fastifyWebsocket);

  const uiDist = findUiDist();
  if (uiDist) await app.register(fastifyStatic, { root: uiDist, prefix: "/" });

  // ---- indexing ----------------------------------------------------------
  let refreshing: Promise<unknown> | null = null;
  let lastRefresh = Date.now();
  const refresh = (): Promise<unknown> => {
    if (!refreshing) {
      refreshing = indexer
        .indexAll()
        .then(() => {
          lastRefresh = Date.now();
        })
        .finally(() => {
          refreshing = null;
        });
    }
    return refreshing;
  };
  const maybeRefresh = async (): Promise<void> => {
    if (Date.now() - lastRefresh > 5000) await refresh();
  };

  // ---- live feed ---------------------------------------------------------
  const livePayload = () =>
    readLiveSessions(lastWrite).map((l) => ({ ...l, workspace: resolver.resolve(l.cwd).name }));

  const clients = new Set<{ send: (data: string) => void }>();
  const broadcast = (msg: unknown): void => {
    const data = JSON.stringify(msg);
    for (const c of clients) {
      try {
        c.send(data);
      } catch {
        clients.delete(c);
      }
    }
  };

  const watcher = new Watcher();
  let debounce: NodeJS.Timeout | null = null;
  watcher.on("registry", () => broadcast({ type: "live", live: livePayload() }));
  watcher.on("transcript", (path) => {
    const sessionId = path.split("/").pop()?.replace(/\.jsonl$/, "") ?? "";
    broadcast({ type: "transcript", sessionId });
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      void refresh().then(() => broadcast({ type: "sessions" }));
    }, 1500);
  });
  watcher.start();

  // ---- API ---------------------------------------------------------------
  const summaries = (): SessionSummary[] => buildSummaries(indexer, resolver);

  app.get("/api/health", async () => ({ ok: true, name: "ccpulse" }));

  app.get("/api/live", async () => livePayload());

  app.get("/api/sessions", async (req) => {
    await maybeRefresh();
    const q = req.query as { workspace?: string; q?: string };
    let list = summaries();
    if (q.workspace) list = list.filter((s) => s.workspace.id === q.workspace);
    if (q.q) {
      const needle = q.q.toLowerCase();
      list = list.filter(
        (s) =>
          (s.title ?? "").toLowerCase().includes(needle) ||
          (s.firstPrompt ?? "").toLowerCase().includes(needle) ||
          (s.cwd ?? "").toLowerCase().includes(needle) ||
          s.id.startsWith(needle),
      );
    }
    return list;
  });

  app.get("/api/sessions/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = indexer.getSession(id);
    if (!session) return reply.code(404).send({ error: "not found" });
    const workspace = resolver.resolve(session.cwd ?? "/");
    const live = readLiveSessions(lastWrite).find((l) => l.sessionId === id) ?? null;
    const subagents = indexer.getSubagents(id);
    return {
      ...session,
      workspace,
      live,
      state: live ? live.state : "ended",
      subagents,
      prompts: indexer.getPrompts(id),
      agentStats: agentStats(subagents),
    };
  });

  app.get("/api/workspaces", async () => {
    await maybeRefresh();
    const groups = groupByWorkspace(summaries(), (s) => s.cwd, resolver);
    return [...groups.entries()].map(([ws, items]) => ({
      ...ws,
      sessionCount: items.length,
      liveCount: items.filter((s) => s.state !== "ended").length,
      needsInput: items.filter((s) => s.state === "needs-input").length,
      lastTs: Math.max(...items.map((s) => s.lastTs ?? 0)),
      tokens: items.reduce((a, s) => a + s.usage.input + s.usage.output + s.usage.cacheWrite + s.usage.cacheRead, 0),
      costUsd: items.reduce((a, s) => a + (s.costUsd ?? 0), 0),
      pricedCount: items.filter((s) => s.costUsd !== null).length,
    }));
  });

  app.get("/api/stats", async (req) => {
    await maybeRefresh();
    const q = req.query as { days?: string };
    const days = q.days ? Math.min(365, Math.max(1, Number.parseInt(q.days, 10) || 30)) : 30;
    const since = Date.now() - days * 86_400_000;
    const list = summaries().filter((s) => (s.lastTs ?? 0) >= since);
    const groups = groupByWorkspace(list, (s) => s.cwd, resolver);
    const perWorkspace = [...groups.entries()].map(([ws, items]) => ({
      id: ws.id,
      name: ws.name,
      sessions: items.length,
      turns: items.reduce((a, s) => a + s.turnCount, 0),
      input: items.reduce((a, s) => a + s.usage.input, 0),
      output: items.reduce((a, s) => a + s.usage.output, 0),
      cacheWrite: items.reduce((a, s) => a + s.usage.cacheWrite, 0),
      cacheRead: items.reduce((a, s) => a + s.usage.cacheRead, 0),
      costUsd: items.reduce((a, s) => a + (s.costUsd ?? 0), 0),
      pricedCount: items.filter((s) => s.costUsd !== null).length,
    }));
    return {
      days,
      perWorkspace: perWorkspace.sort((a, b) => b.input + b.output + b.cacheRead - (a.input + a.output + a.cacheRead)),
      daily: indexer.dailyActivity(since),
    };
  });

  app.get("/api/search", async (req) => {
    const q = (req.query as { q?: string }).q ?? "";
    return indexer.search(q.slice(0, 200), 50);
  });

  app.get("/ws", { websocket: true }, (socket) => {
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
    socket.send(JSON.stringify({ type: "live", live: livePayload() }));
  });

  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "not found" });
    if (uiDist) return reply.type("text/html").send(readFileSync(join(uiDist, "index.html"), "utf8"));
    return reply
      .type("text/html")
      .send("<h1>ccpulse</h1><p>UI not built. Run <code>npm run build -w packages/ui</code>, or use the CLI: <code>ccpulse status</code>.</p>");
  });

  await app.listen({ port: opts.port, host });
  console.log(`ccpulse ui → http://${host}:${opts.port}`);
}
