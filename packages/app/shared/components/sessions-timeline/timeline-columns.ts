import {
  resolveTimelineColumnIndex,
  type TimelineScale as TimelineScaleType,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";

export function resolveActiveTimelineColumnStart({
  fallback,
  originMs,
  scale,
  timestamp,
  totalColumns,
}: {
  fallback: string | null;
  originMs: number | null;
  scale: TimelineScaleType;
  timestamp: string | null;
  totalColumns: number;
}): string | null {
  const column = resolveActiveTimelineColumn({
    originMs,
    scale,
    timestamp,
    totalColumns,
  });
  if (column == null || originMs == null) {
    return fallback;
  }
  return new Date(
    timelineColumnStartMs({ columnIndex: column, originMs, scale })
  ).toISOString();
}

export function resolveActiveTimelineColumn({
  originMs,
  scale,
  timestamp,
  totalColumns,
}: {
  originMs: number | null;
  scale: TimelineScaleType;
  timestamp: string | null;
  totalColumns: number;
}): number | null {
  if (!(timestamp && originMs != null && totalColumns > 0)) {
    return null;
  }
  const instantMs = Date.parse(timestamp);
  if (Number.isNaN(instantMs)) {
    return null;
  }
  return Math.max(
    0,
    Math.min(
      totalColumns - 1,
      resolveTimelineColumnIndex({ instantMs, originMs, scale })
    )
  );
}

export function timestampForTimelineColumn({
  column,
  originMs,
  scale,
  totalColumns,
}: {
  column: number;
  originMs: number | null;
  scale: TimelineScaleType;
  totalColumns: number;
}): string | null {
  if (!(originMs != null && totalColumns > 0)) {
    return null;
  }
  const clampedColumn = Math.max(
    0,
    Math.min(totalColumns - 1, Math.round(column))
  );
  const startMs = timelineColumnStartMs({
    columnIndex: clampedColumn,
    originMs,
    scale,
  });
  const endMs = timelineColumnStartMs({
    columnIndex: clampedColumn + 1,
    originMs,
    scale,
  });
  return new Date(startMs + (endMs - startMs) / 2).toISOString();
}
