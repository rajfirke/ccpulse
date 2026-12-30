import { useEffect, useState } from "react";
import { api, type SessionDetail as Detail, type Turn } from "../api";
import {
  STATE_COLOR,
  STATE_LABEL,
  formatCost,
  formatDuration,
  formatTokens,
  sessionTitle,
  shortModel,
  shortPath,
} from "../format";

export function SessionDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visibleTurns, setVisibleTurns] = useState(40);

  useEffect(() => {
    setDetail(null);
    setError(null);
    setVisibleTurns(40);
    api.session(id).then(setDetail).catch((e: unknown) => setError(String(e)));
  }, [id]);

  if (error) {
    return (
      <aside className="drawer">
        <div className="drawer-head">
          <span>Error</span>
          <button className="close" onClick={onClose}>×</button>
        </div>
        <div className="empty">{error}</div>
      </aside>
    );
  }
  if (!detail) {
    return (
      <aside className="drawer">
        <div className="drawer-head">
          <span>Loading…</span>
          <button className="close" onClick={onClose}>×</button>
        </div>
      </aside>
    );
  }

  const d = detail;
  const maxTool = Math.max(1, ...Object.values(d.toolHistogram));
  const turns = d.turns.slice(-visibleTurns);

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <span className="drawer-title" title={sessionTitle(d)}>{sessionTitle(d)}</span>
        <button className="close" onClick={onClose}>×</button>
      </div>

      <div className="drawer-body">
        <div className="badge-row">
          <span className="badge" style={{ color: STATE_COLOR[d.state], borderColor: STATE_COLOR[d.state] }}>
            ● {STATE_LABEL[d.state]}
          </span>
          <span className="badge">{d.workspace.name}</span>
          <span className="badge">{shortModel(d.model)}</span>
          {d.gitBranch && d.gitBranch !== "HEAD" && <span className="badge">{d.gitBranch}</span>}
        </div>

        <dl className="kv">
          <dt>session</dt><dd className="mono">{d.id}</dd>
          <dt>cwd</dt><dd className="mono">{shortPath(d.cwd)}</dd>
          <dt>model</dt><dd>{d.model ?? "—"} {d.provider && <span className="cell-dim">via {d.provider}</span>}</dd>
          <dt>version</dt><dd>{d.version ?? "—"}</dd>
          <dt>active</dt>
          <dd>
            {d.firstTs && d.lastTs ? `${formatDuration(d.lastTs - d.firstTs)} span` : "—"}
          </dd>
        </dl>

        <div className="stat-grid">
          <div className="stat"><div className="stat-value">{d.turnCount}</div><div className="stat-label">user turns</div></div>
          <div className="stat"><div className="stat-value">{d.assistantTurns}</div><div className="stat-label">assistant</div></div>
          <div className="stat"><div className="stat-value">{d.toolCalls}</div><div className="stat-label">tool calls</div></div>
          <div className="stat"><div className="stat-value">{formatCost(d.costUsd)}</div><div className="stat-label">cost</div></div>
          <div className="stat"><div className="stat-value">{formatTokens(d.usage.input)}</div><div className="stat-label">input</div></div>
          <div className="stat"><div className="stat-value">{formatTokens(d.usage.output)}</div><div className="stat-label">output</div></div>
          <div className="stat"><div className="stat-value">{formatTokens(d.usage.cacheWrite)}</div><div className="stat-label">cache write</div></div>
          <div className="stat"><div className="stat-value">{formatTokens(d.usage.cacheRead)}</div><div className="stat-label">cache read</div></div>
        </div>

        {Object.keys(d.toolHistogram).length > 0 && (
          <div className="tools">
            <div className="section-title">Tools</div>
            {Object.entries(d.toolHistogram)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 12)
              .map(([name, count]) => (
                <div className="tool-row" key={name}>
                  <span className="tool-name">{name}</span>
                  <span className="tool-bar">
                    <span className="tool-fill" style={{ width: `${(count / maxTool) * 100}%` }} />
                  </span>
                  <span className="tool-count">{count}</span>
                </div>
              ))}
          </div>
        )}

        <div className="section-title">Transcript (last {turns.length})</div>
        <div className="transcript">
          {turns.map((t: Turn) => (
            <div key={t.seq} className={`turn turn-${t.role}`}>
              <div className="turn-head">
                <span className="turn-role">{t.role === "user" ? "you" : "claude"}</span>
                <span className="turn-time">{t.ts ? new Date(t.ts).toLocaleString() : ""}</span>
                {t.toolUses.length > 0 && (
                  <span className="turn-tools">{t.toolUses.join(", ")}</span>
                )}
              </div>
              {t.text && <div className="turn-text">{t.text}</div>}
            </div>
          ))}
          {d.turns.length > visibleTurns && (
            <button className="load-more" onClick={() => setVisibleTurns((v) => v + 60)}>
              Show earlier turns ({d.turns.length - visibleTurns} more)
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}