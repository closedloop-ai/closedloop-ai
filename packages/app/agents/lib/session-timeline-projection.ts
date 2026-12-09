import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import { formatTime } from "@repo/app/shared/lib/date-utils";
import {
  resolveTimelineWindowEdges,
  TIMELINE_VISIBLE_COLUMNS,
  type TimelineScale,
} from "@repo/app/shared/lib/timeline-column-clock";
import {
  clampTimelineWindowStart,
  resolveTimelineScaleGeometry,
} from "@repo/app/shared/lib/timeline-scale";

export type TimelineSourceStrip = {
  readonly buckets: readonly ActivityBucket[];
  readonly endMs: number;
  readonly startMs: number;
};

type ProducerBinBounds = {
  readonly endMs: number;
  readonly startMs: number;
};

export type ProjectedTimeline = {
  readonly buckets: ActivityBucket[];
  readonly limitDotEvents: ActivityMarker[];
  readonly markers: ActivityMarker[];
  readonly subColumnSource: boolean;
  readonly windowEndMs: number;
  readonly windowStart: number;
  readonly windowStartMs: number;
} & Pick<
  ReturnType<typeof resolveTimelineScaleGeometry>,
  "columnMs" | "maxWindowStart" | "originMs" | "totalColumns"
>;

export function projectSessionTimeline({
  limitDotEvents,
  markers,
  scale,
  source,
  windowStart,
}: {
  limitDotEvents: readonly ActivityMarker[];
  markers: readonly ActivityMarker[];
  scale: TimelineScale;
  source: TimelineSourceStrip;
  windowStart: number;
}): ProjectedTimeline {
  const geometry = resolveTimelineScaleGeometry({
    endMs: source.endMs,
    scale,
    startMs: source.startMs,
  });
  const safeWindowStart = clampTimelineWindowStart(
    windowStart,
    geometry.maxWindowStart
  );
  const edges = resolveTimelineWindowEdges({
    originMs: geometry.originMs,
    scale,
    windowStart: safeWindowStart,
  });
  const windowStartMs = edges[0] ?? geometry.originMs;
  const windowEndMs = edges[TIMELINE_VISIBLE_COLUMNS] ?? windowStartMs;
  const buckets = createEmptyColumns(edges, scale);
  let widestBinMs = 0;

  for (const bucket of source.buckets) {
    const bounds = resolveProducerBinBounds(bucket);
    if (bounds == null) {
      continue;
    }
    widestBinMs = Math.max(widestBinMs, bounds.endMs - bounds.startMs);
    accumulateSourceBin({
      binEndMs: bounds.endMs,
      binStartMs: bounds.startMs,
      bucket,
      columns: buckets,
      edges,
    });
  }
  apportionColumnCounts(buckets);

  return {
    buckets,
    columnMs: geometry.columnMs,
    limitDotEvents: projectMarkers({
      edges,
      markers: limitDotEvents,
      source,
      windowEndMs,
      windowStartMs,
    }),
    markers: projectMarkers({
      edges,
      markers,
      source,
      windowEndMs,
      windowStartMs,
    }),
    maxWindowStart: geometry.maxWindowStart,
    originMs: geometry.originMs,
    subColumnSource: widestBinMs > geometry.columnMs,
    totalColumns: geometry.totalColumns,
    windowEndMs,
    windowStart: safeWindowStart,
    windowStartMs,
  };
}

function createEmptyColumns(
  edges: readonly number[],
  scale: TimelineScale
): ActivityBucket[] {
  return Array.from({ length: TIMELINE_VISIBLE_COLUMNS }, (_, index) => {
    const columnStartMs = edges[index] ?? 0;
    return {
      binEndMs: edges[index + 1] ?? columnStartMs,
      binStartMs: columnStartMs,
      byModel: emptyStringKeyedRecord(),
      cCache: 0,
      cIn: 0,
      cOut: 0,
      key: `${scale}-${columnStartMs}`,
      label: formatTime(new Date(columnStartMs)),
      tl0: null,
      toolStart: 0,
      total: 0,
    } satisfies ActivityBucket;
  });
}

function accumulateSourceBin({
  binEndMs,
  binStartMs,
  bucket,
  columns,
  edges,
}: {
  binEndMs: number;
  binStartMs: number;
  bucket: ActivityBucket;
  columns: ActivityBucket[];
  edges: readonly number[];
}): void {
  const binMs = binEndMs - binStartMs;
  if (!(binMs > 0)) {
    return;
  }
  for (const [index, column] of columns.entries()) {
    const columnStartMs = edges[index];
    const columnEndMs = edges[index + 1];
    if (columnStartMs == null || columnEndMs == null) {
      continue;
    }
    const overlapMs =
      Math.min(binEndMs, columnEndMs) - Math.max(binStartMs, columnStartMs);
    if (overlapMs <= 0) {
      continue;
    }
    const share = overlapMs / binMs;
    column.cIn += bucket.cIn * share;
    column.cOut += bucket.cOut * share;
    column.cCache += bucket.cCache * share;
    column.total += bucket.total * share;
    column.toolStart += bucket.toolStart * share;
    for (const [model, costs] of Object.entries(bucket.byModel)) {
      const target = column.byModel[model] ?? { cCache: 0, cIn: 0, cOut: 0 };
      target.cIn += costs.cIn * share;
      target.cOut += costs.cOut * share;
      target.cCache += costs.cCache * share;
      column.byModel[model] = target;
    }
    if (bucket.tl0 != null && (column.tl0 == null || bucket.tl0 < column.tl0)) {
      column.tl0 = bucket.tl0;
    }
  }
}

const COUNT_FIELDS = ["toolStart", "total"] as const;

function apportionColumnCounts(columns: ActivityBucket[]): void {
  for (const field of COUNT_FIELDS) {
    const apportioned = apportionLargestRemainder(
      columns.map((column) => column[field])
    );
    for (const [index, column] of columns.entries()) {
      column[field] = apportioned[index] ?? 0;
    }
  }
}

function apportionLargestRemainder(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total)) {
    return values.map(() => 0);
  }
  const floors = values.map((value) => Math.floor(value));
  const apportioned = [...floors];
  let remaining =
    Math.round(total) - floors.reduce((sum, value) => sum + value, 0);
  const byRemainder = values
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort(
      (left, right) =>
        right.remainder - left.remainder || left.index - right.index
    );
  for (const entry of byRemainder) {
    if (remaining <= 0) {
      break;
    }
    apportioned[entry.index] += 1;
    remaining -= 1;
  }
  return apportioned;
}

function projectMarkers({
  edges,
  markers,
  source,
  windowEndMs,
  windowStartMs,
}: {
  edges: readonly number[];
  markers: readonly ActivityMarker[];
  source: TimelineSourceStrip;
  windowEndMs: number;
  windowStartMs: number;
}): ActivityMarker[] {
  const sourceSpanMs = Math.max(1, source.endMs - source.startMs);
  const includeEndBoundary = windowEndMs >= source.endMs;
  const projected: ActivityMarker[] = [];
  for (const marker of markers) {
    const markerMs = resolveMarkerMs(marker, source, sourceSpanMs);
    if (!Number.isFinite(markerMs)) {
      continue;
    }
    if (markerMs < windowStartMs || markerMs > windowEndMs) {
      continue;
    }
    if (markerMs === windowEndMs && !includeEndBoundary) {
      continue;
    }
    projected.push({
      ...marker,
      x: markerColumnPercent(markerMs, edges),
    });
  }
  return projected;
}

function markerColumnPercent(
  markerMs: number,
  edges: readonly number[]
): number {
  for (let index = 0; index < TIMELINE_VISIBLE_COLUMNS; index += 1) {
    const columnStartMs = edges[index];
    const columnEndMs = edges[index + 1];
    if (columnStartMs == null || columnEndMs == null) {
      continue;
    }
    if (markerMs >= columnEndMs) {
      continue;
    }
    const columnMs = columnEndMs - columnStartMs;
    const withinColumn =
      columnMs > 0 ? (markerMs - columnStartMs) / columnMs : 0;
    return ((index + withinColumn) / TIMELINE_VISIBLE_COLUMNS) * 100;
  }
  return 100;
}

function resolveMarkerMs(
  marker: ActivityMarker,
  source: TimelineSourceStrip,
  sourceSpanMs: number
): number {
  if (marker.atMs != null && Number.isFinite(marker.atMs)) {
    return marker.atMs;
  }
  return source.startMs + (marker.x / 100) * sourceSpanMs;
}

function emptyStringKeyedRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

export function resolveProducerBinBounds(
  bucket: ActivityBucket
): ProducerBinBounds | null {
  const { binEndMs, binStartMs } = bucket;
  if (binStartMs == null || binEndMs == null) {
    return null;
  }
  if (!(Number.isFinite(binStartMs) && Number.isFinite(binEndMs))) {
    return null;
  }
  if (!(binEndMs > binStartMs)) {
    return null;
  }
  return { endMs: binEndMs, startMs: binStartMs };
}

export function hasProducerBinBounds(
  buckets: readonly ActivityBucket[]
): boolean {
  return (
    buckets.length > 0 &&
    buckets.every((bucket) => resolveProducerBinBounds(bucket) != null)
  );
}

export function resolveBinMidpointMs(bucket: ActivityBucket): number | null {
  const bounds = resolveProducerBinBounds(bucket);
  if (bounds == null) {
    return null;
  }
  return bounds.startMs + (bounds.endMs - bounds.startMs) / 2;
}
