export type RankingItem = {
  slug: string;
  name: string;
  kind: string;
  rank: number;
  invocations: number;
  sessions: number;
  adoptionBreadth: number;
  errorRate: number | null;
};

export type RankingResponse = {
  items: RankingItem[];
  total: number;
};

export type CohortDeliveryMetrics = {
  locDelta: number | null;
  /**
   * @deprecated ISS-4667 — the KLOC-unit predecessor of {@link locDelta}. A
   * PERCENTAGE lift is unit-free, so a producer that predates ISS-4667 sends the
   * same number under the old name; consumers read it as a straight fallback (no
   * scaling). Never emitted by this repo's producers.
   */
  klocDelta?: number | null;
  successRate: number | null;
  successDelta: number | null;
  tokenEfficiencyDelta: number | null;
  efficiencyTrend: number[];
  mergedPrs: number | null;
  mergedPrsTruncated?: boolean;
  baselineSampleSize?: number | null;
};

export const EMPTY_COHORT_DELIVERY_METRICS: CohortDeliveryMetrics = {
  locDelta: null,
  successRate: null,
  successDelta: null,
  tokenEfficiencyDelta: null,
  efficiencyTrend: [],
  mergedPrs: null,
  mergedPrsTruncated: false,
  baselineSampleSize: null,
};

export const MergedPrsCoverage = {
  Capped: "capped",
  WholeCohort: "whole-cohort",
  Unknown: "unknown",
} as const;
export type MergedPrsCoverage =
  (typeof MergedPrsCoverage)[keyof typeof MergedPrsCoverage];

export function resolveMergedPrsCoverage(
  mergedPrsTruncated: boolean | undefined
): MergedPrsCoverage {
  if (mergedPrsTruncated === true) {
    return MergedPrsCoverage.Capped;
  }
  if (mergedPrsTruncated === false) {
    return MergedPrsCoverage.WholeCohort;
  }
  return MergedPrsCoverage.Unknown;
}

export const BaselineSampleCoverage = {
  Sampled: "sampled",
  WholeWindow: "whole-window",
  Unknown: "unknown",
} as const;
export type BaselineSampleCoverage =
  (typeof BaselineSampleCoverage)[keyof typeof BaselineSampleCoverage];

export function resolveBaselineSampleCoverage(
  baselineSampleSize: number | null | undefined
): BaselineSampleCoverage {
  if (baselineSampleSize === null) {
    return BaselineSampleCoverage.WholeWindow;
  }
  if (
    baselineSampleSize !== undefined &&
    Number.isInteger(baselineSampleSize) &&
    baselineSampleSize > 0
  ) {
    return BaselineSampleCoverage.Sampled;
  }
  return BaselineSampleCoverage.Unknown;
}
