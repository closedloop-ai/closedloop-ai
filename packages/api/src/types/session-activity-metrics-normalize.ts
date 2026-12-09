import {
  asAutonomyBand,
  type SessionActivityMetricsRead,
  UNKNOWN_SESSION_ACTIVITY_METRICS,
} from "./session-activity-metrics";

export const COVERAGE_RATIO_RANGE = { min: 0, max: 1 } as const;

export type RawSessionActivityMetrics = {
  autonomyBand?: unknown;
  coverage?: unknown;
  spendLowConfUsd?: unknown;
  spendMediumConfUsd?: unknown;
  spendHighConfUsd?: unknown;
  segmentCount?: unknown;
  coveredSegmentCount?: unknown;
  classifierVersion?: unknown;
  metricVersion?: unknown;
};

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeAmount(
  value: unknown,
  maxInclusive: number
): number | null {
  const amount = finiteNumber(value);
  if (amount === null || amount < 0 || amount > maxInclusive) {
    return null;
  }
  return amount;
}

export const MAX_ROLLUP_COUNT = 2_147_483_647;

function wholeCount(value: unknown): number | null {
  const count = finiteNumber(value);
  if (count === null || !Number.isInteger(count)) {
    return null;
  }
  if (count < 0 || count > MAX_ROLLUP_COUNT) {
    return null;
  }
  return count;
}

export const MAX_TIER_SPEND_USD = 99_999_999;

export function normalizeSessionActivityMetrics(
  raw: RawSessionActivityMetrics | null | undefined
): SessionActivityMetricsRead {
  if (!raw) {
    return UNKNOWN_SESSION_ACTIVITY_METRICS;
  }
  const coverageRaw = finiteNumber(raw.coverage);
  const coverage =
    coverageRaw !== null &&
    coverageRaw >= COVERAGE_RATIO_RANGE.min &&
    coverageRaw <= COVERAGE_RATIO_RANGE.max
      ? coverageRaw
      : null;

  const low = nonNegativeAmount(raw.spendLowConfUsd, MAX_TIER_SPEND_USD);
  const medium = nonNegativeAmount(raw.spendMediumConfUsd, MAX_TIER_SPEND_USD);
  const high = nonNegativeAmount(raw.spendHighConfUsd, MAX_TIER_SPEND_USD);
  const splitIsWhole = low !== null && medium !== null && high !== null;

  const segmentCount = wholeCount(raw.segmentCount);
  const coveredRaw = wholeCount(raw.coveredSegmentCount);
  const coveredSegmentCount =
    coveredRaw !== null && segmentCount !== null && coveredRaw > segmentCount
      ? null
      : coveredRaw;

  return {
    autonomyBand: asAutonomyBand(
      typeof raw.autonomyBand === "string" ? raw.autonomyBand : null
    ),
    coverage,
    spendLowConfUsd: splitIsWhole ? low : null,
    spendMediumConfUsd: splitIsWhole ? medium : null,
    spendHighConfUsd: splitIsWhole ? high : null,
    segmentCount,
    coveredSegmentCount,
    classifierVersion: wholeCount(raw.classifierVersion),
    metricVersion: wholeCount(raw.metricVersion),
  };
}

export function isSessionActivityMetricsUnknown(
  metrics: SessionActivityMetricsRead
): boolean {
  return Object.values(metrics).every((value) => value === null);
}
