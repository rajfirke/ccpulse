import { useEffect, useState } from "react";
import { api, type SessionDetail as Detail } from "../api";
import {
  formatClock,
  formatCost,
  formatDuration,
  formatTokens,
  sessionTitle,
  shortModel,
  shortPath,
  totalTokens,
} from "../format";
import { AgentsSection } from "./AgentsSection";
import { CopyId } from "./CopyId";
import { PromptsPanel } from "./PromptsPanel";
import { Section } from "./Section";
import { StatePill } from "./StatePill";

interface Kpi {
  label: string;
  value: string;
  sub?: string;
}

export function SessionDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null);
    setError(null);
    api.session(id).then(setDetail).catch((e: unknown) => setError(String(e)));
  }, [id]);

  const closeBtn = (
    <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details">
      ×
    </button>
  );

  if (error) {
    return (
      <aside className="drawer" aria-label="Session details">
        <header className="drawer-head">
          <div className="drawer-title-wrap">
            <h2 className="drawer-title">Could not load this session</h2>
          </div>
          {closeBtn}
        </header>
        <p className="muted pad">{error}</p>
      </aside>
    );
  }

  if (!detail) {
    return (
      <aside className="drawer" aria-label="Session details">
        <header className="drawer-head">
          <div className="drawer-title-wrap">
            <h2 className="drawer-title">Loading</h2>
          </div>
          {closeBtn}
        </header>
      </aside>
    );
  }

  const d = detail;
  const commands = d.prompts.filter((p) => p.kind === "command").length;
  const span = d.firstTs !== null && d.lastTs !== null ? formatDuration(d.lastTs - d.firstTs) : "—";
  const maxTool = Math.max(1, ...Object.values(d.toolHistogram));
  const branch = d.gitBranch && d.gitBranch !== "HEAD" ? d.gitBranch : null;
  const unpriced = d.models.filter((m) => m.costUsd === null && totalTokens(m.usage) > 0).map((m) => m.model);
  const modelCount = d.models.length;

  const costSub =
    d.costUsd === null
      ? "no price for these models"
      : unpriced.length
        ? `excludes ${unpriced.length} unpriced`
        : `${modelCount} ${modelCount === 1 ? "model" : "models"}, all priced`;

  const kpis: Kpi[] = [
    {
      label: "Agents fanned out",
      value: String(d.agentCount),
      sub: d.agentStats.count ? `${d.agentStats.finished} finished` : "none launched",
    },
    {
      label: "Prompts you typed",
      value: String(d.prompts.length),
      sub: commands ? `incl. ${commands} commands` : "no commands",
    },
    { label: "Tool calls", value: String(d.toolCalls), sub: "including agents" },
    { label: "Cost", value: formatCost(d.costUsd), sub: costSub },
    { label: "Input", value: formatTokens(d.usage.input), sub: "tokens, incl. agents" },
    { label: "Output", value: formatTokens(d.usage.output), sub: "tokens, incl. agents" },
    {
      label: "Cache read",
      value: formatTokens(d.usage.cacheRead),
      sub: `${formatTokens(d.usage.cacheWrite)} written`,
    },
    { label: "Span", value: span, sub: d.firstTs !== null ? formatClock(d.firstTs) : undefined },
  ];

  const tools = Object.entries(d.toolHistogram)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);

  return (
    <aside className="drawer" aria-label="Session details">
      <header className="drawer-head">
        <div className="drawer-title-wrap">
          <h2 className="drawer-title" title={sessionTitle(d)}>
            {sessionTitle(d)}
          </h2>
        </div>
        {closeBtn}
      </header>

      <div className="drawer-body">
        <div className="badges">
          <StatePill state={d.state} />
          <span className="badge">{d.workspace.name}</span>
          <span className="badge">{shortModel(d.model)}</span>
          {modelCount > 1 && <span className="badge">{modelCount} models</span>}
          {branch && <span className="badge">{branch}</span>}
        </div>

        <div className="kpis">
          {kpis.map((k) => (
            <div className="kpi" key={k.label}>
              <div className="kpi-value">{k.value}</div>
              <div className="kpi-label">{k.label}</div>
              {k.sub && <div className="kpi-sub">{k.sub}</div>}
            </div>
          ))}
        </div>

        <dl className="kv">
          <dt>Session ID</dt>
          <dd>
            <CopyId id={d.id} className="inline" />
          </dd>
          <dt>Folder</dt>
          <dd className="mono">{shortPath(d.cwd)}</dd>
          <dt>Provider</dt>
          <dd>{d.provider ?? "—"}</dd>
          <dt>Version</dt>
          <dd>{d.version ?? "—"}</dd>
          <dt>Started</dt>
          <dd>{d.firstTs !== null ? formatClock(d.firstTs) : "—"}</dd>
          <dt>Active</dt>
          <dd>{d.lastTs !== null ? formatClock(d.lastTs) : "—"}</dd>
        </dl>

        <Section id="models" title="Cost by model" meta={String(modelCount)}>
          {modelCount ? (
            <>
              <table className="stats-table model-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th className="num">Messages</th>
                    <th className="num">Tokens</th>
                    <th className="num">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {d.models.map((m) => (
                    <tr key={m.model}>
                      <td className="model-name">{m.model}</td>
                      <td className="num">{m.messages}</td>
                      <td className="num">{formatTokens(totalTokens(m.usage))}</td>
                      <td className="num">{formatCost(m.costUsd)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="num">{d.models.reduce((a, m) => a + m.messages, 0)}</td>
                    <td className="num">{formatTokens(totalTokens(d.usage))}</td>
                    <td className="num">{formatCost(d.costUsd)}</td>
                  </tr>
                </tfoot>
              </table>
              {unpriced.length > 0 && (
                <p className="muted note">
                  No price is set for {unpriced.join(", ")}, so those are left out of the total. Add their rates under
                  pricingOverrides in your ccpulse config to include them.
                </p>
              )}
            </>
          ) : (
            <p className="muted">No model usage was recorded.</p>
          )}
        </Section>

        <AgentsSection
          agents={d.subagents}
          stats={d.agentStats}
          sessionStart={d.firstTs}
          sessionEnd={d.lastTs}
        />

        <Section id="tools" title="Tools" meta={String(d.toolCalls)}>
          {tools.length ? (
            tools.map(([name, count]) => (
              <div className="tool-row" key={name}>
                <span className="tool-name">{name}</span>
                <span className="tool-bar">
                  <span className="tool-fill" style={{ width: `${(count / maxTool) * 100}%` }} />
                </span>
                <span className="tool-count">{count}</span>
              </div>
            ))
          ) : (
            <p className="muted">No tool calls recorded.</p>
          )}
        </Section>

        <PromptsPanel prompts={d.prompts} />
      </div>
    </aside>
  );
}
