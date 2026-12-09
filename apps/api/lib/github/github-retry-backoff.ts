export const BACKOFF_BASE_MS = 30 * 60 * 1000;
export const BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;

export function computeNextRetryAt(
  consecutiveFailureCount: number,
  now: Date
): Date {
  const count = consecutiveFailureCount >= 1 ? consecutiveFailureCount : 1;
  const exponent = Math.min(count - 1, 49);
  const delayMs = Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_MAX_MS);
  return new Date(now.getTime() + delayMs);
}
