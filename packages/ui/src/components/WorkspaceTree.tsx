import type { WorkspaceSummary } from "../api";
import { formatTokens, shortPath } from "../format";

interface Props {
  workspaces: WorkspaceSummary[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  totalSessions: number;
  liveTotal: number;
}

export function WorkspaceTree({ workspaces, selected, onSelect, totalSessions, liveTotal }: Props) {
  const sorted = [...workspaces].sort(
    (a, b) => b.liveCount - a.liveCount || b.lastTs - a.lastTs,
  );
  return (
    <nav className="ws-tree">
      <div className="ws-header">Workspaces</div>
      <button
        className={`ws-item ${selected === null ? "active" : ""}`}
        onClick={() => onSelect(null)}
      >
        <span className="ws-name">All sessions</span>
        <span className="ws-meta">
          {liveTotal > 0 && <span className="live-dot" />} {totalSessions}
        </span>
      </button>
      {sorted.map((ws) => (
        <button
          key={ws.id}
          className={`ws-item ${selected === ws.id ? "active" : ""}`}
          onClick={() => onSelect(ws.id)}
          title={shortPath(ws.path)}
        >
          <span className="ws-name">
            {ws.liveCount > 0 && <span className="live-dot" />}
            {ws.name}
          </span>
          <span className="ws-meta">
            {ws.sessionCount}
            {ws.tokens > 0 && <span className="ws-tokens"> · {formatTokens(ws.tokens)}</span>}
          </span>
        </button>
      ))}
      {sorted.length === 0 && <div className="ws-empty">No sessions indexed yet.</div>}
    </nav>
  );
}