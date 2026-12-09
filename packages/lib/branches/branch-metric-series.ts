import type {
  BranchMetricResult,
  BranchMetricSeries,
  BranchMetricWindow,
} from "@repo/api/src/types/branch-metrics";

const DAY_MS = 24 * 60 * 60 * 1000;

export const BRANCH_METRIC_SERIES_MAX_BUCKETS = 12;

const MIN_SERIES_POINTS = 2;

export function buildBranchMetricSeriesWindows(
  window: BranchMetricWindow
): BranchMetricWindow[] {
  if (window.startAt === null) {
    return [];
  }
  const startMs = Date.parse(window.startAt);
  const endMs = Date.parse(window.endAt);
  if (!(Number.isFinite(startMs) && Number.isFinite(endMs))) {
    return [];
  }
  const durationMs = endMs - startMs;
  const bucketCount = Math.min(
    BRANCH_METRIC_SERIES_MAX_BUCKETS,
    Math.floor(durationMs / DAY_MS)
  );
  if (bucketCount < MIN_SERIES_POINTS) {
    return [];
  }
  const windows: BranchMetricWindow[] = [];
  for (let index = 0; index < bucketCount; index += 1) {
    const bucketEndMs =
      index === bucketCount - 1
        ? endMs
        : startMs + Math.round(((index + 1) * durationMs) / bucketCount);
    windows.push({
      startAt: new Date(
        startMs + Math.round((index * durationMs) / bucketCount)
      ).toISOString(),
      endAt: new Date(bucketEndMs).toISOString(),
    });
  }
  return windows;
}

export function bucketSeries<Metrics>(
  buckets: readonly Metrics[],
  pick: (bucket: Metrics) => BranchMetricResult<number>
): BranchMetricSeries | undefined {
  const points = buckets.map((bucket) => pick(bucket).value);
  const finite = points.filter(
    (point) => point !== null && Number.isFinite(point)
  ).length;
  return finite >= MIN_SERIES_POINTS ? points : undefined;
}
