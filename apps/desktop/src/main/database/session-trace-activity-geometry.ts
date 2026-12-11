import { parseIsoMs } from "../session/session-marker-utils.js";

export function formatTraceClockOffset(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function activityExtentMs(
  timelineRows: readonly { createdAt: string }[],
  tokenEvents: readonly { created_at: string }[]
): { minMs: number; maxMs: number } {
  let minMs = Number.NaN;
  let maxMs = Number.NaN;
  const consider = (value: string) => {
    const ms = parseIsoMs(value);
    if (!Number.isFinite(ms)) {
      return;
    }
    if (!(minMs <= ms)) {
      minMs = ms;
    }
    if (!(maxMs >= ms)) {
      maxMs = ms;
    }
  };
  for (const row of timelineRows) {
    consider(row.createdAt);
  }
  for (const event of tokenEvents) {
    consider(event.created_at);
  }
  return { minMs, maxMs };
}

export function clampToRange(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

export function bucketIndex(
  createdAt: string,
  startMs: number,
  bucketMs: number,
  bucketCount: number
): number {
  const eventMs = parseIsoMs(createdAt);
  if (!Number.isFinite(eventMs)) {
    return 0;
  }
  const index = Math.floor((eventMs - startMs) / bucketMs);
  return Math.max(0, Math.min(bucketCount - 1, index));
}
