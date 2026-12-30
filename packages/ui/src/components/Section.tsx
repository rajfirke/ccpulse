import type { ReactNode } from "react";

interface Props {
  id: string;
  title: string;
  meta?: string;
  children: ReactNode;
}

/** A labelled block inside the detail drawer. Sentence case, separated by hairlines. */
export function Section({ id, title, meta, children }: Props) {
  return (
    <section className="dsec" aria-labelledby={`${id}-title`}>
      <header className="dsec-head">
        <h3 id={`${id}-title`}>{title}</h3>
        {meta !== undefined && <span className="count">{meta}</span>}
      </header>
      {children}
    </section>
  );
}
