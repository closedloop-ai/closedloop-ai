import {
  countColumnsToCover,
  floorToLocalColumnBoundary,
  MS_PER_MINUTE,
  resolveTimelineColumnIndex,
  SCALE_MINUTES,
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
} from "./timeline-column-clock";

export const TIMELINE_SCALE_OPTIONS: readonly TimelineScale[] = [
  TimelineScale.FiveMinutes,
  TimelineScale.FifteenMinutes,
  TimelineScale.OneHour,
  TimelineScale.TwelveHours,
];

export function defaultTimelineScale({
  endMs,
  startMs,
}: {
  endMs: number;
  startMs: number;
}): TimelineScale {
  for (const scale of TIMELINE_SCALE_OPTIONS) {
    const geometry = resolveTimelineScaleGeometry({ endMs, scale, startMs });
    if (geometry.maxWindowStart <= 0) {
      return scale;
    }
  }
  return TimelineScale.TwelveHours;
}

export type TimelineScaleGeometry = {
  readonly originMs: number;
  readonly columnMs: number;
  readonly totalColumns: number;
  readonly maxWindowStart: number;
};

export function resolveTimelineScaleGeometry({
  endMs,
  scale,
  startMs,
}: {
  endMs: number;
  scale: TimelineScale;
  startMs: number;
}): TimelineScaleGeometry {
  const columnMs = SCALE_MINUTES[scale] * MS_PER_MINUTE;
  const originMs = floorToLocalColumnBoundary(startMs, scale);
  const totalColumns = Math.max(
    1,
    countColumnsToCover({ endMs, originMs, scale })
  );
  return {
    columnMs,
    maxWindowStart: Math.max(0, totalColumns - TIMELINE_VISIBLE_COLUMNS),
    originMs,
    totalColumns,
  };
}

export function clampTimelineWindowStart(
  windowStart: number,
  maxWindowStart: number
): number {
  if (!Number.isFinite(windowStart)) {
    return 0;
  }
  return Math.max(0, Math.min(maxWindowStart, Math.round(windowStart)));
}

export function followTimelineWindowStart({
  activeColumn,
  currentWindowStart,
  maxWindowStart,
}: {
  activeColumn: number;
  currentWindowStart: number;
  maxWindowStart: number;
}): number {
  if (activeColumn < currentWindowStart) {
    return clampTimelineWindowStart(activeColumn, maxWindowStart);
  }
  if (activeColumn >= currentWindowStart + TIMELINE_VISIBLE_COLUMNS) {
    return clampTimelineWindowStart(
      activeColumn - TIMELINE_VISIBLE_COLUMNS + 1,
      maxWindowStart
    );
  }
  return clampTimelineWindowStart(currentWindowStart, maxWindowStart);
}

export function recentreWindowStartForScale({
  endMs,
  nextScale,
  startMs,
  visibleMidpointMs,
}: {
  endMs: number;
  nextScale: TimelineScale;
  startMs: number;
  visibleMidpointMs: number;
}): number {
  const geometry = resolveTimelineScaleGeometry({
    endMs,
    scale: nextScale,
    startMs,
  });
  const centredStart =
    resolveTimelineColumnIndex({
      instantMs: visibleMidpointMs,
      originMs: geometry.originMs,
      scale: nextScale,
    }) -
    TIMELINE_VISIBLE_COLUMNS / 2;
  return clampTimelineWindowStart(centredStart, geometry.maxWindowStart);
}
