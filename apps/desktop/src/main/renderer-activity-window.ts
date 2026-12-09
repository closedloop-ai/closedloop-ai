export function isRendererRecentlyActive(
  nowMs: number,
  lastDbReadAtMs: number,
  lastUserInputAtMs: number,
  windowMs: number
): boolean {
  const lastActivityAtMs = Math.max(lastDbReadAtMs, lastUserInputAtMs);
  return nowMs - lastActivityAtMs < windowMs;
}
