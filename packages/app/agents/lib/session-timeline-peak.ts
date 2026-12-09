import { getBucketCost } from "@repo/app/agents/components/detail/activity-bucket-rendering";
import {
  resolveProducerBinBounds,
  type TimelineSourceStrip,
} from "@repo/app/agents/lib/session-timeline-projection";
import {
  resolveTimelineColumnIndex,
  type TimelineScale,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";
import { resolveTimelineScaleGeometry } from "@repo/app/shared/lib/timeline-scale";

export function resolveTimelinePeakColumnCost({
  scale,
  source,
}: {
  scale: TimelineScale;
  source: TimelineSourceStrip;
}): number | null {
  const bins: PricedBin[] = [];
  for (const bucket of source.buckets) {
    const bounds = resolveProducerBinBounds(bucket);
    if (bounds == null) {
      continue;
    }
    const cost = getBucketCost(bucket);
    if (!Number.isFinite(cost) || cost < 0) {
      return null;
    }
    bins.push({ cost, endMs: bounds.endMs, startMs: bounds.startMs });
  }
  const { originMs, totalColumns } = resolveTimelineScaleGeometry({
    endMs: source.endMs,
    scale,
    startMs: source.startMs,
  });
  const grid: ColumnGrid = { originMs, scale, totalColumns };
  let peak: number | null = null;
  for (const column of resolveCandidateColumns(bins, grid)) {
    const cost = priceColumn(bins, grid, column);
    if (cost != null) {
      peak = Math.max(peak ?? 0, cost);
    }
  }
  return peak;
}

type PricedBin = {
  readonly cost: number;
  readonly endMs: number;
  readonly startMs: number;
};

type ColumnGrid = {
  readonly originMs: number;
  readonly scale: TimelineScale;
  readonly totalColumns: number;
};

const WALKED_RUN_COLUMNS = 8;
const RUN_END_COLUMNS = 3;
const MS_PER_MINUTE = 60_000;
const WEEK_MS = 7 * 24 * 60 * MS_PER_MINUTE;
const PROBED_SPAN_MS = 53 * WEEK_MS;

function resolveCandidateColumns(
  bins: readonly PricedBin[],
  grid: ColumnGrid
): Set<number> {
  const edgeColumns = [
    ...new Set(
      bins.flatMap((bin) => [
        columnOf(bin.startMs, grid),
        columnOf(bin.endMs, grid),
      ])
    ),
  ].sort((left, right) => left - right);
  const candidates = new Set(edgeColumns);
  for (const [index, edge] of edgeColumns.entries()) {
    const next = edgeColumns[index + 1];
    if (next != null && next - edge > 1) {
      for (const column of widestColumnCandidates(edge + 1, next - 1, grid)) {
        candidates.add(column);
      }
    }
  }
  return candidates;
}

function widestColumnCandidates(
  first: number,
  last: number,
  grid: ColumnGrid
): number[] {
  if (last - first < WALKED_RUN_COLUMNS) {
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }
  const candidates: number[] = [];
  for (let offset = 0; offset < RUN_END_COLUMNS; offset += 1) {
    candidates.push(first + offset, last - offset);
  }
  const runStartMs = columnStartMs(first, grid);
  const probeEndMs = Math.min(
    columnStartMs(last + 1, grid),
    runStartMs + PROBED_SPAN_MS
  );
  for (const transitionMs of findOffsetChanges(runStartMs, probeEndMs)) {
    const column = columnOf(transitionMs, grid);
    for (const near of [column - 1, column, column + 1]) {
      if (near >= first && near <= last) {
        candidates.push(near);
      }
    }
  }
  return candidates;
}

function findOffsetChanges(startMs: number, endMs: number): number[] {
  const changes: number[] = [];
  let sampleMs = startMs;
  while (sampleMs < endMs) {
    const nextMs = Math.min(endMs, sampleMs + WEEK_MS);
    if (utcOffset(sampleMs) !== utcOffset(nextMs)) {
      changes.push(bisectOffsetChange(sampleMs, nextMs));
    }
    sampleMs = nextMs;
  }
  return changes;
}

function bisectOffsetChange(beforeMs: number, afterMs: number): number {
  const beforeOffset = utcOffset(beforeMs);
  let low = beforeMs;
  let high = afterMs;
  while (high - low > MS_PER_MINUTE) {
    const middle = low + Math.floor((high - low) / 2);
    if (utcOffset(middle) === beforeOffset) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

function utcOffset(instantMs: number): number {
  return new Date(instantMs).getTimezoneOffset();
}

function priceColumn(
  bins: readonly PricedBin[],
  grid: ColumnGrid,
  column: number
): number | null {
  const startMs = columnStartMs(column, grid);
  const endMs = columnStartMs(column + 1, grid);
  let cost: number | null = null;
  for (const bin of bins) {
    const overlapMs =
      Math.min(bin.endMs, endMs) - Math.max(bin.startMs, startMs);
    if (overlapMs > 0) {
      cost = (cost ?? 0) + bin.cost * (overlapMs / (bin.endMs - bin.startMs));
    }
  }
  return cost;
}

function columnOf(instantMs: number, grid: ColumnGrid): number {
  const column = resolveTimelineColumnIndex({
    instantMs,
    originMs: grid.originMs,
    scale: grid.scale,
  });
  return Math.min(grid.totalColumns - 1, Math.max(0, column));
}

function columnStartMs(columnIndex: number, grid: ColumnGrid): number {
  return timelineColumnStartMs({
    columnIndex,
    originMs: grid.originMs,
    scale: grid.scale,
  });
}
