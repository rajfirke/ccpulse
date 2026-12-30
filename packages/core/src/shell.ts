/** Single-quote a value for POSIX sh. Safe for spaces, quotes and $() in paths. */
export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}
