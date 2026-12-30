import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  useLiveEvents,
  type SearchHit,
  type SessionSummary,
  type WorkspaceSummary,
} from "./api";
import { WorkspaceTree } from "./components/WorkspaceTree";
import { SessionList } from "./components/SessionList";
import { SessionDetail } from "./components/SessionDetail";
import { StatsPanel } from "./components/StatsPanel";
import { STATE_COLOR, sessionTitle } from "./format";

type View = "sessions" | "stats";

/** Selection lives in the URL (?ws=&session=&view=) so a view can be shared or reloaded. */
const initial = new URLSearchParams(location.search);

export function App() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [selectedWs, setSelectedWs] = useState<string | null>(initial.get("ws"));
  const [selectedSession, setSelectedSession] = useState<string | null>(initial.get("session"));
  const [view, setView] = useState<View>(initial.get("view") === "stats" ? "stats" : "sessions");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const [s, w] = await Promise.all([api.sessions(), api.workspaces()]);
      setSessions(s);
      setWorkspaces(w);
    } catch {
      // server restarting; the live feed will trigger another reload
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const p = new URLSearchParams();
    if (selectedWs) p.set("ws", selectedWs);
    if (selectedSession) p.set("session", selectedSession);
    if (view === "stats") p.set("view", "stats");
    const qs = p.toString();
    history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
  }, [selectedWs, selectedSession, view]);

  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connected = useLiveEvents(() => {
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void reload(), 700);
  });

  const live = useMemo(() => sessions.filter((s) => s.state !== "ended"), [sessions]);
  const waiting = useMemo(() => sessions.filter((s) => s.state === "needs-input"), [sessions]);

  const filtered = useMemo(() => {
    let list = sessions;
    if (selectedWs) list = list.filter((s) => s.workspace.id === selectedWs);
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter(
        (s) =>
          sessionTitle(s).toLowerCase().includes(q) ||
          (s.cwd ?? "").toLowerCase().includes(q) ||
          s.id.startsWith(q),
      );
    }
    const rank = (s: SessionSummary) =>
      ({ "needs-input": 0, busy: 1, idle: 2, unknown: 3, ended: 4 })[s.state];
    return [...list].sort((a, b) => rank(a) - rank(b) || (b.lastTs ?? 0) - (a.lastTs ?? 0));
  }, [sessions, selectedWs, query]);

  const runSearch = async () => {
    if (!query.trim()) {
      setHits(null);
      return;
    }
    try {
      setHits(await api.search(query.trim()));
    } catch {
      setHits([]);
    }
  };

  return (
    <div className={`app ${selectedSession ? "has-drawer" : ""}`}>
      <header className="topbar">
        <div className="brand">ccpulse</div>
        <input
          className="search"
          placeholder="Filter sessions…  (Enter = search transcripts)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!e.target.value) setHits(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void runSearch();
          }}
        />
        <div className="nav">
          <button className={view === "sessions" ? "active" : ""} onClick={() => setView("sessions")}>
            Sessions
          </button>
          <button className={view === "stats" ? "active" : ""} onClick={() => setView("stats")}>
            Stats
          </button>
        </div>
        <div className={`live-count ${connected ? "" : "offline"}`}>
          {connected ? (
            <>
              <span className="live-dot" /> {live.length} live
              {waiting.length > 0 && <span className="waiting"> · {waiting.length} need input</span>}
            </>
          ) : (
            "offline — reconnecting"
          )}
        </div>
      </header>

      {live.length > 0 && (
        <div className="attention">
          {[...waiting, ...live.filter((s) => s.state !== "needs-input")].map((s) => (
            <button
              key={s.id}
              className="chip"
              onClick={() => setSelectedSession(s.id)}
              style={{ borderColor: STATE_COLOR[s.state] }}
            >
              <span style={{ color: STATE_COLOR[s.state] }}>●</span>
              <span className="chip-name">{sessionTitle(s)}</span>
              <span className="chip-ws">{s.workspace.name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="layout">
        <WorkspaceTree
          workspaces={workspaces}
          selected={selectedWs}
          onSelect={setSelectedWs}
          totalSessions={sessions.length}
          liveTotal={live.length}
        />
        <main className="main">
          {loading ? (
            <div className="empty">Loading…</div>
          ) : hits ? (
            <div className="hits">
              <div className="hits-head">
                Transcript matches for “{query}”
                <button onClick={() => setHits(null)}>clear</button>
              </div>
              {hits.map((h, i) => (
                <button key={i} className="hit" onClick={() => setSelectedSession(h.sessionId)}>
                  <div className="hit-title">{h.title ?? h.sessionId.slice(0, 8)}</div>
                  <div className="hit-snippet">{h.snippet}</div>
                </button>
              ))}
              {!hits.length && <div className="empty">No transcript matches.</div>}
            </div>
          ) : view === "stats" ? (
            <StatsPanel />
          ) : (
            <SessionList sessions={filtered} selectedId={selectedSession} onSelect={setSelectedSession} />
          )}
        </main>
        {selectedSession && <SessionDetail id={selectedSession} onClose={() => setSelectedSession(null)} />}
      </div>
    </div>
  );
}
