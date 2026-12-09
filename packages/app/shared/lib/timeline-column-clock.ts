export const TimelineScale = {
  FiveMinutes: "5m",
  FifteenMinutes: "15m",
  OneHour: "1h",
  TwelveHours: "12h",
} as const;

export type TimelineScale = (typeof TimelineScale)[keyof typeof TimelineScale];

export const SCALE_MINUTES: Record<TimelineScale, number> = {
  [TimelineScale.FiveMinutes]: 5,
  [TimelineScale.FifteenMinutes]: 15,
  [TimelineScale.OneHour]: 60,
  [TimelineScale.TwelveHours]: 12 * 60,
};

export const MS_PER_MINUTE = 60_000;

export const TIMELINE_VISIBLE_COLUMNS = 24;

const TWELVE_HOUR_COLUMN = 12;

const MAX_COLUMN_INDEX_CORRECTION = 4;

export function floorToLocalColumnBoundary(
  startMs: number,
  scale: TimelineScale
): number {
  const anchored = new Date(startMs);
  if (scale === TimelineScale.TwelveHours) {
    anchored.setHours(anchored.getHours() < 12 ? 0 : 12, 0, 0, 0);
    return anchored.getTime();
  }
  const columnMinutes = SCALE_MINUTES[scale];
  if (columnMinutes >= 60) {
    anchored.setMinutes(0, 0, 0);
    return anchored.getTime();
  }
  anchored.setMinutes(
    Math.floor(anchored.getMinutes() / columnMinutes) * columnMinutes,
    0,
    0
  );
  return anchored.getTime();
}

export function timelineColumnStartMs({
  columnIndex,
  originMs,
  scale,
}: {
  columnIndex: number;
  originMs: number;
  scale: TimelineScale;
}): number {
  if (scale !== TimelineScale.TwelveHours) {
    const candidateMs =
      originMs + columnIndex * SCALE_MINUTES[scale] * MS_PER_MINUTE;
    return snapToLocalColumnBoundary(candidateMs, scale);
  }
  const anchored = new Date(originMs);
  anchored.setHours(
    anchored.getHours() + columnIndex * TWELVE_HOUR_COLUMN,
    0,
    0,
    0
  );
  return anchored.getTime();
}

export function resolveTimelineColumnIndex({
  instantMs,
  originMs,
  scale,
}: {
  instantMs: number;
  originMs: number;
  scale: TimelineScale;
}): number {
  const columnMs = SCALE_MINUTES[scale] * MS_PER_MINUTE;
  const estimate = Math.floor((instantMs - originMs) / columnMs);
  if (!Number.isFinite(estimate)) {
    return 0;
  }
  let index = estimate;
  for (let step = 0; step < MAX_COLUMN_INDEX_CORRECTION; step += 1) {
    if (
      timelineColumnStartMs({ columnIndex: index, originMs, scale }) > instantMs
    ) {
      index -= 1;
      continue;
    }
    if (
      timelineColumnStartMs({ columnIndex: index + 1, originMs, scale }) <=
      instantMs
    ) {
      index += 1;
      continue;
    }
    return index;
  }
  return index;
}

export function resolveTimelineWindowEdges({
  originMs,
  scale,
  windowStart,
}: {
  originMs: number;
  scale: TimelineScale;
  windowStart: number;
}): number[] {
  return Array.from({ length: TIMELINE_VISIBLE_COLUMNS + 1 }, (_, offset) =>
    timelineColumnStartMs({
      columnIndex: windowStart + offset,
      originMs,
      scale,
    })
  );
}

export function countColumnsToCover({
  endMs,
  originMs,
  scale,
}: {
  endMs: number;
  originMs: number;
  scale: TimelineScale;
}): number {
  const columnMs = SCALE_MINUTES[scale] * MS_PER_MINUTE;
  const estimate = Math.ceil(Math.max(0, endMs - originMs) / columnMs);
  if (!Number.isFinite(estimate)) {
    return 1;
  }
  let columns = Math.max(1, estimate);
  for (let step = 0; step < MAX_COLUMN_INDEX_CORRECTION; step += 1) {
    if (
      timelineColumnStartMs({ columnIndex: columns, originMs, scale }) < endMs
    ) {
      columns += 1;
      continue;
    }
    if (
      columns > 1 &&
      timelineColumnStartMs({ columnIndex: columns - 1, originMs, scale }) >=
        endMs
    ) {
      columns -= 1;
      continue;
    }
    return columns;
  }
  return columns;
}

function localColumnRemainderMs(
  instantMs: number,
  scale: TimelineScale
): number {
  const columnMinutes = SCALE_MINUTES[scale];
  const local = new Date(instantMs);
  const minutesIntoColumn =
    columnMinutes >= 60
      ? local.getMinutes()
      : local.getMinutes() % columnMinutes;
  return (
    minutesIntoColumn * MS_PER_MINUTE +
    local.getSeconds() * 1000 +
    local.getMilliseconds()
  );
}

function snapToLocalColumnBoundary(
  candidateMs: number,
  scale: TimelineScale
): number {
  const remainderMs = localColumnRemainderMs(candidateMs, scale);
  if (remainderMs === 0) {
    return candidateMs;
  }
  const snappedMs = candidateMs - remainderMs;
  return localColumnRemainderMs(snappedMs, scale) === 0
    ? snappedMs
    : candidateMs;
}
