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
import { STATE_GLYPH, sessionTitle } from "./format";

type View = "sessions" | "stats";

/** Selection lives in the URL (?ws=&session=&view=) so a view can be shared or reloaded. */
const initial = new URLSearchParams(location.search);

const RANK: Record<SessionSummary["state"], number> = {
  "needs-input": 0,
  busy: 1,
  idle: 2,
  unknown: 3,
  ended: 4,
};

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

  // Escape closes the detail drawer.
  useEffect(() => {
    if (!selectedSession) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedSession(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSession]);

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
    return [...list].sort((a, b) => RANK[a.state] - RANK[b.state] || (b.lastTs ?? 0) - (a.lastTs ?? 0));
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
          type="search"
          aria-label="Filter sessions, or press Enter to search transcripts"
          placeholder="Filter sessions, or press Enter to search transcripts"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!e.target.value) setHits(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void runSearch();
          }}
        />
        <nav className="nav" aria-label="Views">
          <button type="button" className={view === "sessions" ? "active" : ""} onClick={() => setView("sessions")}>
            Sessions
          </button>
          <button type="button" className={view === "stats" ? "active" : ""} onClick={() => setView("stats")}>
            Usage
          </button>
        </nav>
        <div className={`live-count ${connected ? "" : "offline"}`} role="status">
          {connected ? (
            <>
              <span className="live-dot" aria-hidden="true" /> {live.length} live
              {waiting.length > 0 && <span className="waiting"> {waiting.length} need input</span>}
            </>
          ) : (
            "Offline, reconnecting"
          )}
        </div>
      </header>

      {live.length > 0 && (
        <div className="attention" aria-label="Live sessions">
          {[...waiting, ...live.filter((s) => s.state !== "needs-input")].map((s) => (
            <button
              type="button"
              key={s.id}
              className="chip"
              data-state={s.state}
              onClick={() => setSelectedSession(s.id)}
            >
              <span className="chip-glyph" aria-hidden="true">
                {STATE_GLYPH[s.state]}
              </span>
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
            <div className="empty">Loading sessions</div>
          ) : hits ? (
            <div className="hits">
              <div className="hits-head">
                <span>Transcript matches for “{query}”</span>
                <button type="button" onClick={() => setHits(null)}>
                  Clear
                </button>
              </div>
              {hits.map((h, i) => (
                <button type="button" key={i} className="hit" onClick={() => setSelectedSession(h.sessionId)}>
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
