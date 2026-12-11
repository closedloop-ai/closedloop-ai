const MAX_REPORTED_DURATION_MS = 60_000;

export function isAnalyticsCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function analyticsDurationProperties(
  durationMs: number
): { duration_capped: boolean; duration_ms: number } | null {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  const roundedDuration = Math.round(durationMs);
  return {
    duration_capped: roundedDuration > MAX_REPORTED_DURATION_MS,
    duration_ms: Math.min(roundedDuration, MAX_REPORTED_DURATION_MS),
  };
}

export function analyticsCountBucket(value: number): string {
  if (value === 0) {
    return "0";
  }
  if (value <= 5) {
    return "1-5";
  }
  if (value <= 20) {
    return "6-20";
  }
  if (value <= 100) {
    return "21-100";
  }
  return "101+";
}
