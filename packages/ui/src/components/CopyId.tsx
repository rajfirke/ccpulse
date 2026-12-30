import { useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";

/** A session ID that wraps instead of clipping, and copies to the clipboard on click. */
export function CopyId({ id, className }: { id: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = (e: MouseEvent<HTMLButtonElement>) => {
    // Copying must not also select the row this ID sits in.
    e.stopPropagation();
    navigator.clipboard
      ?.writeText(id)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  const stopRowKeys = (e: KeyboardEvent<HTMLButtonElement>) => e.stopPropagation();

  return (
    <button
      type="button"
      className={`id-copy ${className ?? ""}`}
      onClick={copy}
      onKeyDown={stopRowKeys}
      title="Click to copy session ID"
      aria-label={`Copy session ID ${id}`}
    >
      <span className="id-text">{id}</span>
      <span className="id-state" aria-live="polite">
        {copied ? "Copied" : " "}
      </span>
    </button>
  );
}
