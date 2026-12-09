const MAX_RETRY_AFTER_MS = 30 * 24 * 60 * 60_000;

const DELTA_SECONDS_PATTERN = /^\d+$/;

const HTTP_DATE_PREFIX_PATTERN = /^(?:mon|tue|wed|thu|fri|sat|sun)/i;

export function parseRetryAfterMs(
  header: string | null | undefined,
  nowMs: number
): number | undefined {
  if (!header) {
    return undefined;
  }
  const value = header.trim();
  if (value.length === 0) {
    return undefined;
  }
  const deltaMs = DELTA_SECONDS_PATTERN.test(value)
    ? Number(value) * 1000
    : parseHttpDateDelayMs(value, nowMs);
  if (deltaMs === undefined) {
    return undefined;
  }
  if (
    !Number.isFinite(deltaMs) ||
    deltaMs < 0 ||
    deltaMs > MAX_RETRY_AFTER_MS
  ) {
    return undefined;
  }
  return deltaMs;
}

function parseHttpDateDelayMs(
  value: string,
  nowMs: number
): number | undefined {
  if (!HTTP_DATE_PREFIX_PATTERN.test(value)) {
    return undefined;
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return undefined;
  }
  return Math.max(0, parsed - nowMs);
}
