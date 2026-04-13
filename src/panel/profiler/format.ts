/**
 * Shared formatting utilities for profiler views (Flamegraph, Ranked chart).
 */

const MAX_LENGTH = 40;

/**
 * Format an arbitrary runtime value for display in the profiler's
 * "Why did this render?" panel.
 *
 * Strings are quoted and truncated, objects are JSON-stringified and capped at
 * {@link MAX_LENGTH} characters, and primitives are stringified directly.
 */
export function formatValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') {
    return value.length > MAX_LENGTH
      ? `"${value.slice(0, MAX_LENGTH)}…"`
      : `"${value}"`;
  }
  try {
    const json = JSON.stringify(value);
    return json.length > MAX_LENGTH ? json.slice(0, MAX_LENGTH) + '…' : json;
  } catch {
    return String(value);
  }
}
