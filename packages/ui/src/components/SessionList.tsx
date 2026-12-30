import type { SessionSummary } from "../api";
import {
  STATE_COLOR,
  STATE_LABEL,
  formatAgo,
  formatCost,
  formatTokens,
  sessionTitle,
  shortModel,
  totalTokens,
} from "../format";

interface Props {
  sessions: SessionSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function SessionList({ sessions, selectedId, onSelect }: Props) {
  if (!sessions.length) {
    return <div className="empty">No sessions match.</div>;
  }
  return (
    <div className="session-list">
      <div className="session-row session-head">
        <span className="col-state">State</span>
        <span>Title</span>
        <span>Workspace</span>
        <span className="col-model">Model</span>
        <span className="col-branch">Branch</span>
        <span className="num">Turns</span>
        <span className="num">Tokens</span>
        <span className="num">Cost</span>
        <span className="col-updated">Updated</span>
      </div>
      {sessions.map((s) => (
        <button
          key={s.id}
          className={`session-row ${selectedId === s.id ? "active" : ""}`}
          onClick={() => onSelect(s.id)}
        >
          <span className="state col-state" style={{ color: STATE_COLOR[s.state] }}>
            ● <span className="state-label">{STATE_LABEL[s.state]}</span>
          </span>
          <span className="session-title" title={sessionTitle(s)}>
            {sessionTitle(s)}
          </span>
          <span className="cell-dim">{s.workspace.name}</span>
          <span className="cell-dim col-model">{shortModel(s.model)}</span>
          <span className="cell-dim col-branch">{s.gitBranch && s.gitBranch !== "HEAD" ? s.gitBranch : "—"}</span>
          <span className="num">{s.turnCount}</span>
          <span className="num">{formatTokens(totalTokens(s.usage))}</span>
          <span className="num">{formatCost(s.costUsd)}</span>
          <span className="cell-dim col-updated">{s.state !== "ended" ? "live" : formatAgo(s.lastTs)}</span>
        </button>
      ))}
    </div>
  );
}
