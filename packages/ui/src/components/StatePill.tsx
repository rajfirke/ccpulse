import type { SessionState } from "../api";
import { STATE_GLYPH, STATE_LABEL } from "../format";

/** Status is always glyph + label; the color only reinforces it. */
export function StatePill({ state }: { state: SessionState }) {
  return (
    <span className="pill" data-state={state}>
      <span className="glyph" aria-hidden="true">
        {STATE_GLYPH[state]}
      </span>
      {STATE_LABEL[state]}
    </span>
  );
}
