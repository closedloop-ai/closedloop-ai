export function exponentialBackoffMs(
  attemptCount: number,
  baseMs: number,
  maxMs: number
): number {
  const count = attemptCount >= 1 ? Math.floor(attemptCount) : 1;
  const exponent = Math.min(count - 1, 49);
  const raw = baseMs * 2 ** exponent;
  return Math.min(raw, maxMs);
}
