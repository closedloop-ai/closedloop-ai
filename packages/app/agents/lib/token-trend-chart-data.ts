import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import type {
  TokenTrendPoint,
  TokenTrendResponse,
} from "@repo/api/src/types/agent-component-analytics";
import type { TimeSeries } from "@repo/api/src/types/insights";
import type { TimeSeriesMarker } from "@repo/design-system/components/ui/time-series-area-chart";
import { UsageMetric } from "../../insights/components/overview/usage-graph-toggles";
import { coerceHash, versionLabelForHash } from "./version-label";

export function bucketDay(value: unknown): string {
  const UNKNOWN_BUCKET = "unknown";
  if (typeof value === "string") {
    return value.slice(0, 10) || UNKNOWN_BUCKET;
  }
  if (value instanceof Date || typeof value === "number") {
    const asDate = new Date(value);
    return Number.isNaN(asDate.getTime())
      ? UNKNOWN_BUCKET
      : asDate.toISOString().slice(0, 10);
  }
  return UNKNOWN_BUCKET;
}

function metricValue(
  point: TokenTrendPoint,
  metric: UsageMetric
): number | null {
  if (metric === UsageMetric.Cost) {
    return Number.isFinite(point.estimatedCostUsd)
      ? point.estimatedCostUsd
      : null;
  }
  return (
    finiteOrZero(point.inputTokens) +
    finiteOrZero(point.outputTokens) +
    finiteOrZero(point.cacheReadTokens) +
    finiteOrZero(point.cacheWriteTokens)
  );
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

const UNATTRIBUTED_MODEL = "Unattributed";

function modelKeyOf(point: TokenTrendPoint): string {
  return declaredModelKey(point.model);
}

function modelKeyOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function declaredModelKey(value: unknown): string {
  return modelKeyOrNull(value) ?? UNATTRIBUTED_MODEL;
}

export function buildTokenTrendSeries(
  data: TokenTrendResponse | undefined,
  metric: UsageMetric
): TimeSeries {
  const sourcePoints =
    data && Array.isArray(data.points)
      ? data.points.filter(isTokenTrendPoint)
      : [];
  if (!data || sourcePoints.length === 0) {
    return { series: [], points: [] };
  }
  const modelKeys = new Set<string>();
  for (const declared of Array.isArray(data.models) ? data.models : []) {
    const key = modelKeyOrNull(declared);
    if (key !== null) {
      modelKeys.add(key);
    }
  }
  for (const point of sourcePoints) {
    modelKeys.add(modelKeyOf(point));
  }
  const series = [...modelKeys].map((model) => ({ key: model, label: model }));
  const byDate = new Map<string, Record<string, number>>();
  for (const point of sourcePoints) {
    const value = metricValue(point, metric);
    if (value === null) {
      continue;
    }
    const date = bucketDay(point.sessionStartedAt);
    const model = modelKeyOf(point);
    const values: Record<string, number> =
      byDate.get(date) ?? Object.create(null);
    values[model] = (values[model] ?? 0) + value;
    byDate.set(date, values);
  }
  const points = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, values]) => ({ date, values: { ...values } }));
  return { series, points };
}

export type UsageSessionVersion = {
  sessionId: string;
  versionHash?: string | null;
};

function firstUsedDayByHash(
  usageSessions: readonly UsageSessionVersion[],
  points: readonly TokenTrendPoint[]
): Map<string, string> {
  const hashBySession = new Map<string, string>();
  for (const usage of usageSessions) {
    const hash = coerceHash(usage.versionHash);
    if (hash) {
      hashBySession.set(usage.sessionId, hash);
    }
  }
  const firstDay = new Map<string, string>();
  for (const point of points) {
    const hash = hashBySession.get(point.sessionId);
    if (!hash) {
      continue;
    }
    const day = bucketDay(point.sessionStartedAt);
    if (day === "unknown") {
      continue;
    }
    const prior = firstDay.get(hash);
    if (!prior || day < prior) {
      firstDay.set(hash, day);
    }
  }
  return firstDay;
}

export function buildVersionMarkers(
  versions: readonly ComponentVersion[],
  usageSessions: readonly UsageSessionVersion[],
  data: TokenTrendResponse | undefined
): TimeSeriesMarker[] {
  if (versions.length === 0) {
    return [];
  }
  const points = Array.isArray(data?.points)
    ? data.points.filter(isTokenTrendPoint)
    : [];
  const firstUsed = firstUsedDayByHash(usageSessions, points);
  const markers: TimeSeriesMarker[] = [];
  const seenHashes = new Set<string>();
  for (const version of versions) {
    const hash = coerceHash(version.hash);
    if (hash && seenHashes.has(hash)) {
      continue;
    }
    if (hash) {
      seenHashes.add(hash);
    }
    const label = versionLabelForHash(version.hash, versions) ?? "revision";
    const createdDay = bucketDay(version.createdAt);
    if (createdDay !== "unknown") {
      markers.push({
        date: createdDay,
        label,
        description: `${label} created ${createdDay}`,
      });
    }
    const usedDay = firstUsed.get(hash);
    if (usedDay) {
      markers.push({
        date: usedDay,
        label: `${label} used`,
        description: `${label} first used ${usedDay}`,
      });
    }
  }
  return markers;
}

function isTokenTrendPoint(point: unknown): point is TokenTrendPoint {
  return typeof point === "object" && point !== null;
}
