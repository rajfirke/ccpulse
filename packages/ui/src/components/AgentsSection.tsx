import type { AgentStats, Subagent } from "../api";
import { formatCost, formatSeconds, formatTokens, shortModel, totalTokens, typeName } from "../format";
import { FanoutTimeline } from "./FanoutTimeline";
import { Section } from "./Section";

interface Props {
  agents: Subagent[];
  stats: AgentStats;
  sessionStart: number | null;
  sessionEnd: number | null;
}

function finishLabel(finished: boolean | null): { text: string; glyph: string; no: boolean } {
  if (finished === true) return { text: "Finished", glyph: "●", no: false };
  if (finished === false) return { text: "Did not finish", glyph: "◆", no: true };
  return { text: "Status unknown", glyph: "○", no: false };
}

export function AgentsSection({ agents, stats, sessionStart, sessionEnd }: Props) {
  if (!agents.length) {
    return (
      <Section id="agents" title="Agents fanned out" meta="0">
        <p className="muted">This session launched no agents.</p>
      </Section>
    );
  }

  const maxTokens = Math.max(1, ...agents.map((a) => totalTokens(a.usage)));
  const longestAgent = stats.longest ? agents.find((a) => a.agentId === stats.longest?.agentId) : undefined;

  return (
    <Section id="agents" title="Agents fanned out" meta={String(agents.length)}>
      <dl className="pairs">
        <div>
          <dt>Finished</dt>
          <dd>
            {stats.finished} of {stats.count}
            {stats.unknownStatus ? ` (${stats.unknownStatus} unknown)` : ""}
          </dd>
        </div>
        <div>
          <dt>Average run</dt>
          <dd>{stats.avgDurationMs !== null ? formatSeconds(stats.avgDurationMs) : "—"}</dd>
        </div>
        <div>
          <dt>Agent tokens</dt>
          <dd>{formatTokens(stats.totalTokens)}</dd>
        </div>
        <div>
          <dt>Agent cost</dt>
          <dd>
            {stats.pricedCount ? formatCost(stats.costUsd) : "n/a"}
            {stats.pricedCount > 0 && stats.pricedCount < stats.count
              ? ` for ${stats.pricedCount} of ${stats.count}`
              : ""}
          </dd>
        </div>
        <div>
          <dt>Models</dt>
          <dd>{stats.models.map((m) => shortModel(m)).join(", ") || "—"}</dd>
        </div>
        <div>
          <dt>Top tools</dt>
          <dd>{stats.topTools.map((t) => `${t.name} ${t.count}`).join(", ") || "—"}</dd>
        </div>
        <div>
          <dt>Longest run</dt>
          <dd>
            {stats.longest && longestAgent
              ? `${typeName(longestAgent.agentType)}, ${formatSeconds(stats.longest.durationMs)}`
              : "—"}
          </dd>
        </div>
      </dl>

      <FanoutTimeline agents={agents} sessionStart={sessionStart} sessionEnd={sessionEnd} />

      <ul className="agent-list">
        {agents.map((a) => {
          const tok = totalTokens(a.usage);
          const fin = finishLabel(a.finished);
          const run =
            a.firstTs !== null && a.lastTs !== null ? formatSeconds(a.lastTs - a.firstTs) : "—";
          return (
            <li key={a.agentId} className="agent">
              <div className="agent-head">
                <span className="agent-type">{typeName(a.agentType)}</span>
                <span className="finish" data-s={fin.no ? "no" : "ok"}>
                  <span aria-hidden="true">{fin.glyph} </span>
                  {fin.text}
                </span>
              </div>
              {a.description && <p className="agent-desc">{a.description}</p>}
              <dl className="agent-facts">
                <div>
                  <dt>Model</dt>
                  <dd>{shortModel(a.model)}</dd>
                </div>
                <div>
                  <dt>Turns</dt>
                  <dd>{a.turns}</dd>
                </div>
                <div>
                  <dt>Tools</dt>
                  <dd>{a.toolCalls}</dd>
                </div>
                <div>
                  <dt>Run</dt>
                  <dd>{run}</dd>
                </div>
                <div>
                  <dt>Tokens</dt>
                  <dd>{formatTokens(tok)}</dd>
                </div>
                <div>
                  <dt>Cost</dt>
                  <dd>{formatCost(a.costUsd)}</dd>
                </div>
              </dl>
              <div className="tok-track" aria-hidden="true">
                <span style={{ width: `${(tok / maxTokens) * 100}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
