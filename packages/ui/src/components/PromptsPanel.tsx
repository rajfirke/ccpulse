import { useMemo, useState } from "react";
import type { Prompt } from "../api";
import { formatClock } from "../format";
import { Section } from "./Section";

const PAGE = 40;

/** Every message the user typed, in full, oldest first. Nothing is truncated. */
export function PromptsPanel({ prompts }: { prompts: Prompt[] }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const numbered = useMemo(() => prompts.map((p, i) => ({ p, n: i + 1 })), [prompts]);
  const q = query.trim().toLowerCase();
  const matches = q ? numbered.filter(({ p }) => p.text.toLowerCase().includes(q)) : numbered;
  const shown = matches.slice(0, limit);
  const commands = prompts.filter((p) => p.kind === "command").length;

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  return (
    <Section id="prompts" title="Prompts you typed" meta={String(prompts.length)}>
      <p className="muted" style={{ marginBottom: 10 }}>
        {commands
          ? `Includes ${commands} slash ${commands === 1 ? "command" : "commands"}. Tool results are not prompts.`
          : "Every message you typed, in full, oldest first. Tool results are not prompts."}
      </p>

      {prompts.length > 0 && (
        <input
          type="search"
          className="field"
          placeholder="Filter prompts"
          aria-label="Filter prompts"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(PAGE);
          }}
        />
      )}

      {!prompts.length && <p className="muted">No prompts were recorded for this session.</p>}
      {prompts.length > 0 && matches.length === 0 && <p className="muted">No prompt matches “{query}”.</p>}

      <ol className="prompt-list">
        {shown.map(({ p, n }) => (
          <li key={p.seq} className="prompt">
            <div className="prompt-head">
              <span className="prompt-no">{n}</span>
              {p.ts !== null && <time dateTime={new Date(p.ts).toISOString()}>{formatClock(p.ts)}</time>}
              {p.kind === "command" && <span className="tag">command</span>}
              <button type="button" className="ghost" onClick={() => copy(p.text)} aria-label={`Copy prompt ${n}`}>
                Copy
              </button>
            </div>
            <div className="prompt-text">{p.text}</div>
          </li>
        ))}
      </ol>

      {matches.length > shown.length && (
        <button type="button" className="ghost wide" onClick={() => setLimit((l) => l + PAGE)}>
          Show {Math.min(PAGE, matches.length - shown.length)} more
        </button>
      )}
    </Section>
  );
}
