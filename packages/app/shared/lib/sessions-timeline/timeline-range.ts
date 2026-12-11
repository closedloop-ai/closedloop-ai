const HOUR_MS = 3_600_000;

export type TimeRange = {
  startMs: number;
  endMs: number;
  spanMs: number;
};

export function hourRange(hourStarts: readonly string[]): TimeRange | null {
  let startMs = Number.POSITIVE_INFINITY;
  let endMs = Number.NEGATIVE_INFINITY;
  for (const hourStart of hourStarts) {
    const ms = Date.parse(hourStart);
    if (Number.isNaN(ms)) {
      continue;
    }
    startMs = Math.min(startMs, ms);
    endMs = Math.max(endMs, ms + HOUR_MS);
  }
  if (startMs === Number.POSITIVE_INFINITY) {
    return null;
  }
  return { startMs, endMs, spanMs: Math.max(1, endMs - startMs) };
}

export function timeRange(
  starts: readonly string[],
  ends: readonly (string | null)[]
): TimeRange | null {
  let startMs = Number.POSITIVE_INFINITY;
  let endMs = Number.NEGATIVE_INFINITY;
  for (const start of starts) {
    const ms = Date.parse(start);
    if (!Number.isNaN(ms)) {
      startMs = Math.min(startMs, ms);
      endMs = Math.max(endMs, ms);
    }
  }
  for (const end of ends) {
    if (end == null) {
      continue;
    }
    const ms = Date.parse(end);
    if (!Number.isNaN(ms)) {
      endMs = Math.max(endMs, ms);
    }
  }
  if (
    startMs === Number.POSITIVE_INFINITY ||
    endMs === Number.NEGATIVE_INFINITY
  ) {
    return null;
  }
  return { startMs, endMs, spanMs: Math.max(1, endMs - startMs) };
}

export function fractionOf(range: TimeRange, ms: number): number {
  return Math.min(1, Math.max(0, (ms - range.startMs) / range.spanMs));
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatClock(ms: number): string {
  const date = new Date(ms);
  const rawHour = date.getHours();
  const suffix = rawHour < 12 ? "am" : "pm";
  const hour = rawHour % 12 || 12;
  const minutes = date.getMinutes();
  const mm = minutes ? `:${String(minutes).padStart(2, "0")}` : "";
  return `${WEEKDAYS[date.getDay()]} ${hour}${mm}${suffix}`;
}
