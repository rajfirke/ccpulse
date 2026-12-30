import { useEffect, useState } from "react";
import { api, type StatsResponse } from "../api";
import { formatCost, formatTokens } from "../format";

export function StatsPanel() {
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [days, setDays] = useState(30);

  useEffect(() => {
    api.stats(days).then(setStats).catch(() => setStats(null));
  }, [days]);

  if (!stats) return <div className="empty">Loading stats…</div>;

  const maxTurns = Math.max(1, ...stats.daily.map((d) => d.turns));
  const totalTokens = stats.perWorkspace.reduce(
    (a, w) => a + w.input + w.output + w.cacheWrite + w.cacheRead,
    0,
  );
  const totalCost = stats.perWorkspace.reduce((a, w) => a + w.costUsd, 0);
  const anyPriced = stats.perWorkspace.some((w) => w.pricedCount > 0);

  return (
    <div className="stats">
      <div className="stats-head">
        <h2>Usage by workspace</h2>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
        </select>
      </div>

      <div className="stat-grid wide">
        <div className="stat"><div className="stat-value">{formatTokens(totalTokens)}</div><div className="stat-label">total tokens</div></div>
        <div className="stat"><div className="stat-value">{anyPriced ? formatCost(totalCost) : "n/a"}</div><div className="stat-label">cost (known pricing)</div></div>
        <div className="stat"><div className="stat-value">{stats.perWorkspace.length}</div><div className="stat-label">workspaces</div></div>
        <div className="stat"><div className="stat-value">{stats.daily.length}</div><div className="stat-label">active days</div></div>
      </div>

      <div className="chart">
        <div className="section-title">Daily prompts</div>
        <div className="bars">
          {stats.daily.map((d) => (
            <div className="bar-col" key={d.day} title={`${d.day}: ${d.turns} turns`}>
              <div className="bar" style={{ height: `${(d.turns / maxTurns) * 100}%` }} />
              <div className="bar-label">{d.day.slice(5)}</div>
            </div>
          ))}
        </div>
      </div>

      <table className="stats-table">
        <thead>
          <tr>
            <th>Workspace</th><th>Sessions</th><th>Turns</th><th>Input</th>
            <th>Output</th><th>Cache read</th><th>Cost</th>
          </tr>
        </thead>
        <tbody>
          {stats.perWorkspace.map((w) => (
            <tr key={w.id}>
              <td>{w.name}</td>
              <td className="num">{w.sessions}</td>
              <td className="num">{w.turns}</td>
              <td className="num">{formatTokens(w.input)}</td>
              <td className="num">{formatTokens(w.output)}</td>
              <td className="num">{formatTokens(w.cacheRead)}</td>
              <td className="num">{w.pricedCount ? formatCost(w.costUsd) : "n/a"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}