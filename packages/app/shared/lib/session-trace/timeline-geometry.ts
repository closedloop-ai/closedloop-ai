import type {
  ActivityBucket,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { clamp, clampPercent } from "@repo/api/src/utils/math";
import {
  getDateMs,
  getTimedRowBounds,
  getTurnItemMs,
  hasTimedTraceRow,
  hasTraceRow,
  type SessionTimelineWindow,
} from "./timeline-window-bounds";

export type SessionTranscriptRows = {
  readonly turnItems?: readonly TurnItem[] | null;
};

export function getLimitDotPercent(
  window: SessionTimelineWindow | null,
  session: SessionTranscriptRows,
  timestamp: unknown,
  fallbackRow: number
): number {
  return (
    getWindowPercent(window, timestamp) ??
    getTraceRowPercent(session, fallbackRow)
  );
}

export function getWindowPercent(
  window: SessionTimelineWindow | null,
  timestamp: unknown
): number | null {
  const timestampMs = getDateMs(timestamp);
  if (
    !(window && Number.isFinite(timestampMs) && window.endMs > window.startMs)
  ) {
    return null;
  }
  return clampPercent(
    ((timestampMs - window.startMs) / (window.endMs - window.startMs)) * 100
  );
}

export function alignBucketRowsToTranscript(
  buckets: ActivityBucket[],
  session: SessionTranscriptRows,
  window: SessionTimelineWindow | null
): ActivityBucket[] {
  const timedRows = (session.turnItems ?? []).filter(hasTimedTraceRow);
  if (timedRows.length === 0 || !window) {
    return demoteUnrepairedJumpRows(buckets);
  }
  const { minMs: activityMinMs, maxMs: activityMaxMs } =
    getTimedRowBounds(timedRows);
  const startMs = clamp(activityMinMs, window.startMs, window.endMs);
  const endMs = clamp(activityMaxMs, startMs, window.endMs);
  const spanMs = Math.max(1, endMs - startMs);

  const firstRowByBucket = new Array<number | null>(buckets.length).fill(null);
  const firstMsByBucket = new Array<number>(buckets.length).fill(
    Number.POSITIVE_INFINITY
  );
  let earliestMs = Number.POSITIVE_INFINITY;
  let earliestRow = timedRows[0]._row;
  for (const row of timedRows) {
    const ms = getTurnItemMs(row);
    if (ms < earliestMs) {
      earliestMs = ms;
      earliestRow = row._row;
    }
    const index = getBucketIndexFromMs(ms, startMs, spanMs, buckets.length);
    if (ms < firstMsByBucket[index]) {
      firstMsByBucket[index] = ms;
      firstRowByBucket[index] = row._row;
    }
  }

  let carry = earliestRow;
  return buckets.map((bucket, index) => {
    const resolved = firstRowByBucket[index];
    if (resolved != null) {
      carry = resolved;
    }
    if (bucket.tl0 == null || bucket.tl0 === carry) {
      return bucket;
    }
    return { ...bucket, tl0: carry };
  });
}

export function getTraceRowPercent(
  session: SessionTranscriptRows,
  fallbackRow: number
): number {
  const rows = session.turnItems?.filter(hasTraceRow) ?? [];
  if (rows.length <= 1) {
    return 0;
  }
  const index = rows.findIndex((row) => row._row >= fallbackRow);
  if (index >= 0) {
    return (index / (rows.length - 1)) * 100;
  }
  return 100;
}

export function getBucketIndexFromMs(
  value: number,
  firstMs: number,
  spanMs: number,
  bucketCount: number
): number {
  return clamp(
    Math.floor(((value - firstMs) / spanMs) * bucketCount),
    0,
    bucketCount - 1
  );
}

function demoteUnrepairedJumpRows(buckets: ActivityBucket[]): ActivityBucket[] {
  if (buckets.every((bucket) => bucket.tl0 == null)) {
    return buckets;
  }
  return buckets.map((bucket) =>
    bucket.tl0 == null ? bucket : { ...bucket, tl0: null }
  );
}

export function buildTraceRowInstants(
  items: readonly TurnItem[]
): ReadonlyMap<number, number> {
  const instants = new Map<number, number>();
  for (const item of items) {
    if (hasTimedTraceRow(item)) {
      instants.set(item._row, getTurnItemMs(item));
    }
  }
  return instants;
}
