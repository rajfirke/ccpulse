import type { ModelUsage, SessionSummary } from "../api";
import {
  STATE_GLYPH,
  STATE_LABEL,
  formatAgo,
  formatCost,
  formatTokens,
  sessionTitle,
  shortModel,
  totalTokens,
} from "../format";
import { CopyId } from "./CopyId";

/** Primary model, with a count of the others when a session used several. */
export function modelLabel(s: { model: string | null; models: ModelUsage[] }): string {
  const primary = shortModel(s.model);
  return s.models.length > 1 ? `${primary} +${s.models.length - 1}` : primary;
}

/** Every model with its message count and cost, shown on hover. */
function modelTitle(models: ModelUsage[]): string | undefined {
  if (models.length <= 1) return undefined;
  return models
    .map((m) => `${m.model}: ${m.messages} messages, ${m.costUsd === null ? "no price set" : formatCost(m.costUsd)}`)
    .join("\n");
}

/** Cost is summed per model. A "*" marks a total that leaves out unpriced models. */
export function costLabel(s: SessionSummary): { text: string; title?: string } {
  if (s.costUsd === null) {
    return { text: "n/a", title: s.models.length ? "No price is set for these models" : undefined };
  }
  const unpriced = s.models.filter((m) => m.costUsd === null && totalTokens(m.usage) > 0);
  if (!unpriced.length) return { text: formatCost(s.costUsd) };
  return {
    text: `${formatCost(s.costUsd)}*`,
    title: `Excludes ${unpriced.map((m) => m.model).join(", ")} (no price set)`,
  };
}

interface Props {
  sessions: SessionSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function SessionList({ sessions, selectedId, onSelect }: Props) {
  if (!sessions.length) {
    return <div className="empty">No sessions match this filter.</div>;
  }
  return (
    <div className="session-list">
      <div className="session-row session-head">
        <span className="col-state">State</span>
        <span>Title</span>
        <span className="col-id">Session ID</span>
        <span className="col-ws">Workspace</span>
        <span className="col-model">Model</span>
        <span className="col-branch">Branch</span>
        <span className="num">Prompts</span>
        <span className="num col-agents">Agents</span>
        <span className="num col-tokens">Tokens</span>
        <span className="num">Cost</span>
        <span className="col-updated">Active</span>
      </div>
      {sessions.map((s) => {
        const cost = costLabel(s);
        return (
          <div
            key={s.id}
            role="button"
            tabIndex={0}
            className={`session-row ${selectedId === s.id ? "active" : ""}`}
            aria-pressed={selectedId === s.id}
            onClick={() => onSelect(s.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(s.id);
              }
            }}
          >
            <span className="col-state">
              <span className="pill" data-state={s.state}>
                <span className="glyph" aria-hidden="true">
                  {STATE_GLYPH[s.state]}
                </span>
                {STATE_LABEL[s.state]}
              </span>
            </span>
            <span className="cell-title" title={sessionTitle(s)}>
              {sessionTitle(s)}
            </span>
            <span className="col-id">
              <CopyId id={s.id} />
            </span>
            <span className="cell-muted col-ws">{s.workspace.name}</span>
            <span className="cell-muted col-model" title={modelTitle(s.models)}>
              {modelLabel(s)}
            </span>
            <span className="cell-muted col-branch">{s.gitBranch && s.gitBranch !== "HEAD" ? s.gitBranch : "—"}</span>
            <span className="num">{s.turnCount}</span>
            <span className="num col-agents">{s.agentCount || "—"}</span>
            <span className="num col-tokens">{formatTokens(totalTokens(s.usage))}</span>
            <span className="num" title={cost.title}>
              {cost.text}
            </span>
            <span className="cell-muted col-updated">{s.state !== "ended" ? "Active" : formatAgo(s.lastTs)}</span>
          </div>
        );
      })}
    </div>
  );
}
