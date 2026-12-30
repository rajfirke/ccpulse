import { useState } from "react";
import type { Subagent } from "../api";
import { categoryVar, formatSeconds, formatTokens, shortModel, typeName, typeOrder } from "../format";

const ROW_H = 30;
const MAX_LEGEND = 6;

interface Props {
  agents: Subagent[];
  sessionStart: number | null;
  sessionEnd: number | null;
}

/**
 * When each agent ran, against the session's own span. One bar per agent,
 * colored by agent type in fixed slot order. Every bar is focusable, and its
 * tooltip shows the same values as the list below it (the table view).
 */
export function FanoutTimeline({ agents, sessionStart, sessionEnd }: Props) {
  const [activeId, setActiveId] = useState<string | null>(null);

  const timed = agents.filter((a) => a.firstTs !== null && a.lastTs !== null);
  if (!timed.length) {
    return <p className="muted">Timing was not recorded for these agents.</p>;
  }

  const starts = timed.map((a) => a.firstTs as number);
  const ends = timed.map((a) => a.lastTs as number);
  const t0 = Math.min(sessionStart ?? Infinity, ...starts);
  const t1 = Math.max(sessionEnd ?? -Infinity, ...ends);
  const span = Math.max(1000, t1 - t0);

  const order = typeOrder(agents);
  const legend = order.slice(0, MAX_LEGEND);
  const hasOther = order.length > MAX_LEGEND;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const activeIndex = timed.findIndex((a) => a.agentId === activeId);
  const active = activeIndex >= 0 ? timed[activeIndex] : undefined;

  return (
    <figure className="fanout" aria-label="Agent timeline">
      {order.length >= 2 && (
        <ul className="legend" aria-label="Agent types">
          {legend.map((t) => (
            <li key={t}>
              <span className="swatch" style={{ background: categoryVar(t, order) }} aria-hidden="true" />
              {t}
            </li>
          ))}
          {hasOther && (
            <li>
              <span className="swatch" style={{ background: "var(--cat-other)" }} aria-hidden="true" />
              Other
            </li>
          )}
        </ul>
      )}

      <div className="fan-body">
        {timed.map((a) => {
          const startFrac = ((a.firstTs as number) - t0) / span;
          const widthFrac = Math.max(0.008, ((a.lastTs as number) - (a.firstTs as number)) / span);
          const type = typeName(a.agentType);
          const dur = formatSeconds((a.lastTs as number) - (a.firstTs as number));
          return (
            <div className="fan-row" key={a.agentId}>
              <div className="fan-label">
                <span className="fan-type">{type}</span>
                {a.description && <span className="fan-desc">{a.description}</span>}
              </div>
              <div className="fan-track">
                <button
                  type="button"
                  className="fan-bar"
                  style={{
                    left: `${startFrac * 100}%`,
                    width: `${widthFrac * 100}%`,
                    background: categoryVar(type, order),
                  }}
                  aria-label={`${type}, ran ${dur}${a.description ? `: ${a.description}` : ""}`}
                  onFocus={() => setActiveId(a.agentId)}
                  onBlur={() => setActiveId(null)}
                  onPointerEnter={() => setActiveId(a.agentId)}
                  onPointerLeave={() => setActiveId(null)}
                />
              </div>
            </div>
          );
        })}

        {active && activeIndex >= 0 && (
          <div
            className="fan-tip"
            style={{
              top: (activeIndex + 1) * ROW_H,
              left: `calc(var(--label-w) + (100% - var(--label-w)) * ${Math.min(
                ((active.firstTs as number) - t0) / span,
                0.55,
              )})`,
            }}
          >
            <div className="tip-value">{formatSeconds((active.lastTs as number) - (active.firstTs as number))}</div>
            <div>{typeName(active.agentType)}</div>
            {active.description && <div className="tip-line">{active.description}</div>}
            <div className="tip-line">Model {shortModel(active.model)}</div>
            <div className="tip-line">
              {formatTokens(active.usage.input + active.usage.output + active.usage.cacheWrite + active.usage.cacheRead)}{" "}
              tokens, {active.toolCalls} tool calls
            </div>
          </div>
        )}
      </div>

      <div className="fan-axis" aria-hidden="true">
        <span />
        <div className="fan-axis-track">
          {ticks.map((t) => (
            <span
              key={t}
              style={{ left: `${t * 100}%` }}
              className={t === 0 ? "edge-start" : t === 1 ? "edge-end" : undefined}
            >
              {t === 0 ? "start" : `+${formatSeconds(span * t)}`}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
