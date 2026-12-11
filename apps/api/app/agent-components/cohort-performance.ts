import {
  type CohortDeliveryMetrics,
  EMPTY_COHORT_DELIVERY_METRICS,
} from "@repo/api/src/types/analytics";
import {
  type LocPerDollarCostMember,
  locPerDollarDenominatorCost,
  locPerDollarFromPopulation,
} from "@repo/api/src/utils/loc-per-dollar";
import {
  type SessionLocEntry,
  sumSessionLocDedupedByBranch,
} from "@repo/api/src/utils/session-loc";
import type { withDb } from "@repo/database";
import { isLocEnriched } from "@repo/lib/branches/loc-per-dollar";
import {
  countPredicateBindParameters,
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
} from "@/lib/postgres-bind-parameters";
import {
  type BaselineSessionWindow,
  baselineSessionWhere,
  computeDedupedBaselineLoc,
} from "./cohort-baseline-loc";
import {
  CohortMetricScope,
  type CorruptCohortMetricCounts,
  hasNegativeLoc,
  reportBaselineOverBindCeiling,
  reportCorruptCohortMetric,
} from "./cohort-metric-integrity";
import {
  COHORT_SESSION_SELECT,
  type CohortSessionScalars,
  loadCohortFallbackBranchIdentities,
  type PrOutcome,
  prOutcomeOf,
  walkCohort,
} from "./cohort-walk";
import {
  type SessionLocBranchIdentity,
  sessionLocEntryBranchIdentity,
} from "./session-loc-branch-identity";
import { BIND_PARAMETERS_RESERVED_PER_STATEMENT } from "./usage-bind-budget";

type DbClient = Parameters<Parameters<typeof withDb>[0]>[0];

export const BASELINE_SAMPLE_CAP = 500;
const EFFICIENCY_TREND_BUCKETS = 8;

export const EMPTY_COHORT_METRICS: CohortDeliveryMetrics =
  EMPTY_COHORT_DELIVERY_METRICS;

export type CohortPerformanceOptions = {
  cohortSampled: boolean;
};

export function sessionLoc(
  linesAdded: number | null,
  linesRemoved: number | null
): number {
  return (linesAdded ?? 0) + (linesRemoved ?? 0);
}

export function tokensPerLocOf(
  tokenTotal: number,
  locTotal: number
): number | null {
  if (tokenTotal <= 0 || locTotal <= 0) {
    return null;
  }
  return tokenTotal / locTotal;
}

export function klocPer1kTokensOf(
  locTotal: number,
  tokenTotal: number
): number | null {
  if (locTotal <= 0 || tokenTotal <= 0) {
    return null;
  }
  return locTotal / 1000 / (tokenTotal / 1000);
}

export function pctDelta(
  cohort: number | null,
  baseline: number | null
): number | null {
  if (cohort === null || baseline === null || baseline === 0) {
    return null;
  }
  return Math.round(((cohort - baseline) / Math.abs(baseline)) * 100);
}

export function tokenEfficiencyDeltaOf(
  cohortTokensPerLoc: number | null,
  baselineTokensPerLoc: number | null
): number | null {
  if (
    cohortTokensPerLoc === null ||
    baselineTokensPerLoc === null ||
    baselineTokensPerLoc === 0
  ) {
    return null;
  }
  return Math.round(
    ((baselineTokensPerLoc - cohortTokensPerLoc) / baselineTokensPerLoc) * 100
  );
}

export function ppDelta(
  cohortPct: number | null,
  baselinePct: number | null
): number | null {
  if (cohortPct === null || baselinePct === null) {
    return null;
  }
  return Math.round(cohortPct - baselinePct);
}

export function efficiencyTrendOf(
  points: readonly EfficiencyTrendPoint[],
  bucketCount = EFFICIENCY_TREND_BUCKETS
): number[] {
  if (points.length === 0) {
    return [];
  }
  const { min, max } = timeBounds(points);
  const span = max - min;
  const locEntriesByBucket: SessionLocEntry[][] = Array.from(
    { length: bucketCount },
    () => []
  );
  const tokByBucket = new Array<number>(bucketCount).fill(0);
  for (const point of points) {
    const ratio = span === 0 ? 1 : (point.time - min) / span;
    const index = Math.min(bucketCount - 1, Math.floor(ratio * bucketCount));
    locEntriesByBucket[index].push({
      loc: point.loc,
      locSource: point.locSource,
      repositoryFullName: point.repositoryFullName,
      branch: point.branch,
    });
    tokByBucket[index] += point.tokens;
  }
  return locEntriesByBucket.map(
    (entries, i) =>
      klocPer1kTokensOf(
        sumSessionLocDedupedByBranch(entries),
        tokByBucket[i]
      ) ?? 0
  );
}

export type EfficiencyTrendPoint = SessionLocEntry & {
  time: number;
  tokens: number;
};

function successRateOf(outcome: PrOutcome): number | null {
  if (outcome.total === 0) {
    return null;
  }
  return (outcome.sessionsWithMergedPr / outcome.total) * 100;
}

function cohortLocEntry(
  row: CohortSessionScalars,
  fallbackBranchBySession: ReadonlyMap<string, SessionLocBranchIdentity>
): SessionLocEntry {
  const branchIdentity = sessionLocEntryBranchIdentity(
    row.artifactId,
    fallbackBranchBySession,
    row.repositoryFullName
  );
  return {
    loc: sessionLoc(row.linesAdded, row.linesRemoved),
    locSource: row.locSource,
    repositoryFullName: branchIdentity.repositoryFullName,
    branch: branchIdentity.branch,
  };
}

function sumScalars(
  rows: readonly CohortSessionScalars[],
  fallbackBranchBySession: ReadonlyMap<string, SessionLocBranchIdentity>
): {
  loc: number;
  tokens: number;
  cost: number;
  coverageComplete: boolean;
  corrupt: CorruptCohortMetricCounts;
} {
  let tokens = 0;
  let unmeasuredLocRows = 0;
  const costMembers: LocPerDollarCostMember[] = [];
  for (const row of rows) {
    tokens += Number(row.inputTokens) + Number(row.outputTokens);
    if (
      !isLocEnriched({ additions: row.linesAdded, deletions: row.linesRemoved })
    ) {
      unmeasuredLocRows += 1;
    }
    costMembers.push({ costUsd: rowCostUsd(row) });
  }
  const denominator = locPerDollarDenominatorCost(costMembers);
  const loc = sumSessionLocDedupedByBranch(
    rows.map((row) => cohortLocEntry(row, fallbackBranchBySession))
  );
  const corrupt = corruptCohortCounts(rows);
  return {
    loc,
    tokens,
    cost: denominator.cost,
    coverageComplete:
      denominator.coverageComplete &&
      (corrupt.negativeLocRows ?? 0) === 0 &&
      (loc > 0 || unmeasuredLocRows === 0),
    corrupt,
  };
}

function rowCostUsd(row: CohortSessionScalars): number | null {
  return row.estimatedCost === null ? null : Number(row.estimatedCost);
}

function corruptCohortCounts(
  rows: readonly CohortSessionScalars[]
): CorruptCohortMetricCounts {
  let negativeCostRows = 0;
  let negativeLocRows = 0;
  let minimumCostUsd: number | null = null;
  for (const row of rows) {
    if (hasNegativeLoc(row)) {
      negativeLocRows += 1;
    }
    const costUsd = rowCostUsd(row);
    if (costUsd !== null && costUsd < 0) {
      negativeCostRows += 1;
      minimumCostUsd =
        minimumCostUsd === null ? costUsd : Math.min(minimumCostUsd, costUsd);
    }
  }
  return {
    negativeCostRows,
    minimumCostUsd,
    negativeLocRows,
    rowCount: rows.length,
  };
}

export async function computeCohortPerformance(
  db: DbClient,
  organizationId: string,
  cohortSessionIds: readonly string[],
  options: CohortPerformanceOptions
): Promise<CohortDeliveryMetrics> {
  if (cohortSessionIds.length === 0) {
    return EMPTY_COHORT_METRICS;
  }
  const { cohortSampled } = options;

  const walk = await walkCohort(db, organizationId, cohortSessionIds);

  if (walk.scalars.length === 0) {
    return { ...EMPTY_COHORT_METRICS, mergedPrsTruncated: cohortSampled };
  }

  const baselineWindow = baselineWindowFor(cohortSessionIds, walk.scalars, {
    organizationId,
    cohortSampled,
  });

  const [fallbackBranchBySession, baseline] = await Promise.all([
    loadCohortFallbackBranchIdentities(
      db,
      organizationId,
      walk.fallbackSessionIds
    ),
    baselineWindow
      ? loadBaselineComparators(db, organizationId, baselineWindow)
      : Promise.resolve(null),
  ]);

  const cohortScalars = sumScalars(walk.scalars, fallbackBranchBySession);
  reportCorruptCohortMetric(
    organizationId,
    CohortMetricScope.Cohort,
    cohortScalars.corrupt
  );
  const cohortLocPerDollar = locPerDollarFromPopulation({
    lines: cohortScalars.loc,
    cost: cohortScalars.cost,
    coverageComplete: cohortScalars.coverageComplete,
  });
  const cohortTokensPerLoc = tokensPerLocOf(
    cohortScalars.tokens,
    cohortScalars.loc
  );
  const cohortSuccessRate = successRateOf(walk.prOutcome);

  const efficiencyTrend = efficiencyTrendOf(
    walk.scalars.map((row) => ({
      time: row.sessionStartedAt.getTime(),
      tokens: Number(row.inputTokens) + Number(row.outputTokens),
      ...cohortLocEntry(row, fallbackBranchBySession),
    }))
  );

  return {
    locDelta: pctDelta(cohortLocPerDollar, baseline?.locPerDollar ?? null),
    successRate: cohortSuccessRate,
    successDelta: ppDelta(cohortSuccessRate, baseline?.successRate ?? null),
    tokenEfficiencyDelta: tokenEfficiencyDeltaOf(
      cohortTokensPerLoc,
      baseline?.tokensPerLoc ?? null
    ),
    efficiencyTrend,
    mergedPrs: walk.prOutcome.distinctMergedPrs.size,
    mergedPrsTruncated: cohortSampled,
    baselineSampleSize: baseline ? baselineSampleSizeOf(baseline) : null,
  };
}

function baselineSampleSizeOf(baseline: BaselineComparators): number | null {
  if (baseline.sampleSize === 0) {
    return null;
  }
  const sampled =
    baseline.sampleSize >= BASELINE_SAMPLE_CAP ||
    baseline.sampleSize < baseline.windowSessionCount;
  return sampled ? baseline.sampleSize : null;
}

function baselineWindowFor(
  cohortSessionIds: readonly string[],
  cohortRows: readonly CohortSessionScalars[],
  scope: { organizationId: string; cohortSampled: boolean }
): BaselineSessionWindow | null {
  if (scope.cohortSampled) {
    return null;
  }
  const bounds = timeBounds(
    cohortRows.map((row) => ({ time: row.sessionStartedAt.getTime() }))
  );
  const window: BaselineSessionWindow = {
    organizationId: scope.organizationId,
    excludedSessionIds: cohortSessionIds,
    startDate: new Date(bounds.min),
    endDate: new Date(bounds.max),
  };
  const bindParameters =
    countPredicateBindParameters(baselineSessionWhere(window)) +
    BIND_PARAMETERS_RESERVED_PER_STATEMENT;
  if (bindParameters > POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS) {
    reportBaselineOverBindCeiling(scope.organizationId, {
      cohortSize: cohortSessionIds.length,
      bindParameters,
      ceiling: POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
    });
    return null;
  }
  return window;
}

type BaselineComparators = {
  locPerDollar: number | null;
  tokensPerLoc: number | null;
  successRate: number | null;
  sampleSize: number;
  windowSessionCount: number;
};

async function loadBaselineComparators(
  db: DbClient,
  organizationId: string,
  baseline: BaselineSessionWindow
): Promise<BaselineComparators> {
  const baselineWhere = baselineSessionWhere(baseline);
  const [baselineAgg, dedupedLoc, baselineRows] = await Promise.all([
    db.sessionDetail.aggregate({
      where: baselineWhere,
      _sum: {
        estimatedCost: true,
        inputTokens: true,
        outputTokens: true,
      },
      _count: { _all: true, estimatedCost: true },
      _min: { estimatedCost: true },
    }),
    computeDedupedBaselineLoc(db, baseline),
    db.sessionDetail.findMany({
      where: baselineWhere,
      select: COHORT_SESSION_SELECT,
      orderBy: { sessionStartedAt: "desc" },
      take: BASELINE_SAMPLE_CAP,
    }),
  ]);

  const baselineTokens =
    Number(baselineAgg._sum.inputTokens ?? 0n) +
    Number(baselineAgg._sum.outputTokens ?? 0n);
  const baselineCost = Number(baselineAgg._sum.estimatedCost ?? 0);
  const costCoverage = baselineCostCoverage({
    rowCount: baselineAgg._count._all,
    pricedRows: baselineAgg._count.estimatedCost,
    minimumCostUsd:
      baselineAgg._min.estimatedCost === null
        ? null
        : Number(baselineAgg._min.estimatedCost),
  });
  reportCorruptCohortMetric(organizationId, CohortMetricScope.Baseline, {
    negativeCostRows: null,
    minimumCostUsd: costCoverage.minimumCostUsd,
    negativeLocRows: null,
    rowCount: costCoverage.rowCount,
  });
  return {
    locPerDollar: locPerDollarFromPopulation({
      lines: dedupedLoc.loc,
      cost: baselineCost,
      coverageComplete: !dedupedLoc.truncated && costCoverage.complete,
    }),
    tokensPerLoc: dedupedLoc.truncated
      ? null
      : tokensPerLocOf(baselineTokens, dedupedLoc.loc),
    successRate: successRateOf(prOutcomeOf(baselineRows)),
    sampleSize: baselineRows.length,
    windowSessionCount: baselineAgg._count._all,
  };
}

function baselineCostCoverage(aggregate: {
  rowCount: number;
  pricedRows: number;
  minimumCostUsd: number | null;
}): { complete: boolean; minimumCostUsd: number | null; rowCount: number } {
  const unpricedRows = Math.max(0, aggregate.rowCount - aggregate.pricedRows);
  const hasNegativeCost =
    aggregate.minimumCostUsd !== null && aggregate.minimumCostUsd < 0;
  return {
    complete: unpricedRows === 0 && !hasNegativeCost,
    minimumCostUsd: aggregate.minimumCostUsd,
    rowCount: aggregate.rowCount,
  };
}

function timeBounds(points: readonly { time: number }[]): {
  min: number;
  max: number;
} {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    if (point.time < min) {
      min = point.time;
    }
    if (point.time > max) {
      max = point.time;
    }
  }
  return { min, max };
}
