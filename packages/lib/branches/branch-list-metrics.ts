import {
  type BranchListMetricBundle,
  type BranchListMetricValue,
  type BranchListWindowScopedMetrics,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  type BranchMetricResult,
  type BranchMetricSeries,
  type BranchMetricWindow,
} from "@repo/api/src/types/branch-metrics";
import { locPerDollarFromPopulation } from "@repo/api/src/utils/loc-per-dollar";
import {
  type BranchMetricCostContribution,
  costCoverageFlagHolds,
  costEvidenceIsComplete,
  reconcileAllocatedCost,
} from "./branch-cost-evidence";
import type { BranchMetricCostFacts } from "./branch-cost-facts";
import type { BranchPenseroPointsInput } from "./branch-detail-pensero-points";
import {
  memoizedPushedChangeIdentities,
  reconcilePublicationLoc,
  reconcileStatusSnapshots,
} from "./branch-list-metric-reconcilers";
import { branchListMetricWindowPlan } from "./branch-list-metric-windows";
import { canonicalPenseroPointsPerDollarResult } from "./branch-list-pensero-points";
import {
  complete,
  emptyCohortResult,
  hasNoMeasuredPopulation,
  noData,
  notApplicable,
  partial,
  unavailable,
} from "./branch-metric-results";
import { bucketSeries } from "./branch-metric-series";
import {
  type AdjacentBranchMetricWindows,
  branchIsInMetricCohortWindow,
  branchMetricWindowOverlapsInterval,
  buildBranchMetricComparison,
  isTimestampInBranchMetricWindow,
  locEvidenceAffectsWindow,
  parseInstantMs,
  timestampIsTrustworthy,
} from "./branch-metric-windows";
import {
  type BranchMetricLocContribution,
  type BranchMetricLocCoverageGap,
  sumBranchPublicationLoc,
} from "./branch-publication-loc";
import {
  type BranchMetricPullRequestFacts,
  branchMetricWindowKey,
  calculateMedianPrSize,
  calculateMergeRate,
} from "./branch-pull-request-metrics";
import {
  hasPushedLocEvidence,
  pushedLocEvidenceIsComplete,
} from "./branch-pushed-loc";

export type { BranchMetricCostContribution } from "./branch-cost-evidence";
export type { BranchMetricLocContribution } from "./branch-publication-loc";

export type BranchMetricActivityEvidence = {
  sourceEventId: string;
  occurredAt: string | null;
};

export type BranchMetricStatusSnapshot = {
  branchId: string;
  currentActive: boolean | null;
  priorActive: boolean | null;
  lastActivityAt?: string | null;
};

export type BranchMetricPullRequestEvidence = {
  identity: string;
  mergedAt: string | null;
  closedAt: string | null;
  additions: number | null;
  deletions: number | null;
  githubId?: string | null;
};

export type BranchMetricPullRequestCoverageGap = {
  branchId?: string;
  occurredAt: string | null;
};

export type BranchListMetricInput = {
  cohortSize: number;
  cohortCoverageComplete?: boolean;
  lastActiveEvents: readonly BranchMetricActivityEvidence[];
  lastActiveCoverageComplete: boolean;
  statusSnapshots: readonly BranchMetricStatusSnapshot[];
  currentStatusIsHistorical?: boolean;
  locContributions: readonly BranchMetricLocContribution[];
  locCoverageGaps?: readonly BranchMetricLocCoverageGap[];
  locCoverageComplete?: boolean;
  locCompleteBranchIds: readonly string[];
  pushCaptureObserved?: boolean;
  populationObserved?: boolean;
  capturedPushContributions?: readonly BranchMetricLocContribution[];
  pullRequests?: readonly BranchMetricPullRequestEvidence[];
  pullRequestCoverageComplete?: boolean;
  pullRequestCoverageGaps?: readonly BranchMetricPullRequestCoverageGap[];
  pullRequestFacts?: BranchMetricPullRequestFacts;
  costFacts?: BranchMetricCostFacts;
  aiSpendFacts?: BranchMetricCostFacts;
  costContributions: readonly BranchMetricCostContribution[];
  costCompleteBranchIds: readonly string[];
  locPerDollarCostContributions?: readonly BranchMetricCostContribution[];
  locPerDollarQualifyingSessionIds?: readonly string[];
  locPerDollarCostCoverageComplete?: boolean;
  canonicalEstimatedCostUsd?: number;
  penseroPoints?: BranchPenseroPointsInput | null;
  evaluationNow?: string;
};

export function calculateBranchListMetrics(
  input: BranchListMetricInput,
  windows: AdjacentBranchMetricWindows
): BranchListMetricBundle {
  const current = calculateWindowMetrics(
    input,
    windows.current,
    false,
    windows.requested
  );
  const prior = windows.prior
    ? calculateWindowMetrics(input, windows.prior, true)
    : null;
  const buckets = branchListMetricWindowPlan(windows).buckets.map((bucket) =>
    calculateWindowMetrics(input, bucket)
  );
  const pushedLocPerDollar = metricValue(
    current.pushedLocPerDollar,
    prior?.pushedLocPerDollar,
    windows,
    bucketSeries(buckets, (bucket) => bucket.pushedLocPerDollar)
  );
  const penseroSpendWindow = windows.requested ?? windows.current;
  const penseroPointsPerDollar = canonicalPenseroPointsPerDollarResult(
    input,
    input.costFacts ? calculateAiSpend(input, penseroSpendWindow) : undefined
  );
  return {
    period: windows.period,
    label: windows.label,
    window: windows.current,
    cohortSize: input.cohortSize,
    lastActiveAt: calculateLastActive(input),
    activeBranches: metricValue(
      current.activeBranches,
      prior?.activeBranches,
      windows
    ),
    locPerDollar: metricValue(
      current.locPerDollar,
      prior?.locPerDollar,
      windows,
      bucketSeries(buckets, (bucket) => bucket.locPerDollar)
    ),
    medianPrSize: metricValue(
      current.medianPrSize,
      prior?.medianPrSize,
      windows,
      bucketSeries(buckets, (bucket) => bucket.medianPrSize)
    ),
    aiSpendUsd: metricValue(
      current.aiSpendUsd,
      prior?.aiSpendUsd,
      windows,
      bucketSeries(buckets, (bucket) => bucket.aiSpendUsd)
    ),
    mergeRatePct: metricValue(
      current.mergeRatePct,
      prior?.mergeRatePct,
      windows,
      bucketSeries(buckets, (bucket) => bucket.mergeRatePct)
    ),
    canonicalLocPerDollar: {
      current: canonicalLocPerDollarResult(input, windows.current),
      ...(input.costFacts && pushedLocPerDollar.comparison
        ? { comparison: pushedLocPerDollar.comparison }
        : {}),
    },
    ...(penseroPointsPerDollar
      ? { penseroPointsPerDollar: { current: penseroPointsPerDollar } }
      : {}),
    totalLocPushed: metricValue(
      current.totalLocPushed,
      prior?.totalLocPushed,
      windows,
      bucketSeries(buckets, (bucket) => bucket.totalLocPushed)
    ),
    pushedLocPerDollar,
    windowScoped: calculateWindowScopedMetrics(input, windows),
  };
}

type WindowMetrics = {
  activeBranches: BranchMetricResult<number>;
  locPerDollar: BranchMetricResult<number>;
  medianPrSize: BranchMetricResult<number>;
  aiSpendUsd: BranchMetricResult<number>;
  mergeRatePct: BranchMetricResult<number>;
  totalLocPushed: BranchMetricResult<number>;
  pushedLocPerDollar: BranchMetricResult<number>;
};

function calculateWindowMetrics(
  input: BranchListMetricInput,
  window: BranchMetricWindow,
  prior = false,
  pullRequestWindow: BranchMetricWindow = window
): WindowMetrics {
  if (input.cohortCoverageComplete === false) {
    return {
      activeBranches: unavailable(),
      locPerDollar: unavailable(),
      medianPrSize: unavailable(),
      aiSpendUsd: unavailable(),
      mergeRatePct: unavailable(),
      totalLocPushed: unavailable(),
      pushedLocPerDollar: unavailable(),
    };
  }
  return {
    activeBranches: calculateActiveBranches(input, prior),
    locPerDollar: input.costFacts
      ? calculatePushedLocPerDollar(input, window)
      : calculateLocPerDollar(input, window),
    medianPrSize: calculateMedianPrSize(input, pullRequestWindow),
    aiSpendUsd: calculateAiSpend(input, window),
    mergeRatePct: calculateMergeRate(input, pullRequestWindow),
    totalLocPushed: calculateTotalLocPushed(input, window),
    pushedLocPerDollar: calculatePushedLocPerDollar(input, window),
  };
}

function calculateLastActive(
  input: BranchListMetricInput
): BranchMetricResult<string> {
  if (input.cohortCoverageComplete === false) {
    return unavailable();
  }
  if (input.cohortSize === 0) {
    return emptyCohortResult(input);
  }
  return calculateBranchLastActiveMetric(
    input.lastActiveEvents,
    input.lastActiveCoverageComplete
  );
}

export function calculateBranchLastActiveMetric(
  events: readonly BranchMetricActivityEvidence[],
  coverageComplete: boolean
): BranchMetricResult<string> {
  const bySource = new Map<string, number>();
  let malformedEvidence = false;
  for (const event of events) {
    const timestamp = parseTimestamp(event.occurredAt);
    if (!event.sourceEventId || timestamp === null) {
      malformedEvidence = true;
      continue;
    }
    bySource.set(
      event.sourceEventId,
      Math.max(bySource.get(event.sourceEventId) ?? timestamp, timestamp)
    );
  }
  let latest = Number.NEGATIVE_INFINITY;
  for (const timestamp of bySource.values()) {
    latest = Math.max(latest, timestamp);
  }
  if (!Number.isFinite(latest)) {
    return unavailable();
  }
  const value = new Date(latest).toISOString();
  if (!coverageComplete) {
    return partial(value);
  }
  return malformedEvidence
    ? partial(value, bySource.size, events.length)
    : complete(value);
}

function calculateActiveBranches(
  input: BranchListMetricInput,
  prior: boolean,
  cohortWindow?: BranchMetricWindow
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  if (
    !prior &&
    input.cohortSize === 0 &&
    input.currentStatusIsHistorical === true
  ) {
    return unavailable();
  }
  const reconciled = reconcileStatusSnapshots(input.statusSnapshots);
  if (reconciled.conflicted) {
    return unavailable();
  }
  const scoped =
    cohortWindow === undefined
      ? reconciled.values
      : reconciled.values.filter((snapshot) =>
          branchIsInMetricCohortWindow(
            snapshot.lastActivityAt,
            cohortWindow,
            input.evaluationNow
          )
        );
  const resolvedState = (item: BranchMetricStatusSnapshot) =>
    prior ? item.priorActive : item.currentActive;
  if (scoped.some((item) => resolvedState(item) === null)) {
    return unavailable();
  }
  if (
    scoped.length === 0 &&
    reconciled.values.some((item) => resolvedState(item) === null)
  ) {
    return unavailable();
  }
  const value = scoped.filter((item) => resolvedState(item) === true).length;
  if (reconciled.values.length !== input.cohortSize) {
    return cohortWindow === undefined
      ? partial(value, reconciled.values.length, input.cohortSize)
      : partial(value);
  }
  return complete(value);
}

function calculateLocPerDollar(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  const denominatorContributions =
    input.locPerDollarCostContributions ?? input.costContributions;
  const qualifyingSessions = new Set(
    input.locPerDollarQualifyingSessionIds ??
      denominatorContributions.map((item) => item.sessionId)
  );
  const costCoverageComplete =
    input.locPerDollarCostCoverageComplete ?? costCoverageFlagHolds(input);
  if (qualifyingSessions.size === 0) {
    return costCoverageComplete ? noData() : unavailable();
  }

  const locEvidence = reconcilePublicationLoc(input.locContributions);
  const windowedLoc = locEvidence.values.filter((contribution) =>
    locEvidenceFallsInWindow(contribution.occurredAt, window)
  );
  const locCoverageComplete =
    locCoverageIsComplete(input, window) &&
    !locEvidence.conflicted &&
    !locEvidence.malformed &&
    locEvidence.values.every((contribution) =>
      timestampIsTrustworthy(contribution.occurredAt)
    );
  const costEvidence = reconcileAllocatedCost(denominatorContributions, window);
  const completeCost = costEvidenceIsComplete(
    costCoverageComplete,
    costEvidence
  );
  if (costEvidence.included === 0) {
    return noCostEvidence(completeCost);
  }
  if (costEvidence.total <= 0) {
    return completeCost ? notApplicable() : unavailable();
  }
  if (windowedLoc.length === 0 && !locCoverageComplete) {
    return unavailable();
  }

  const eachPopulationComplete = locCoverageComplete && completeCost;
  const value = locPerDollarFromPopulation({
    lines: sumBranchPublicationLoc(windowedLoc),
    cost: costEvidence.total,
    coverageComplete: true,
  });
  if (value === null) {
    return unavailable();
  }
  if (eachPopulationComplete) {
    return complete(value);
  }
  return partial(
    value,
    undefined,
    undefined,
    BranchMetricDisclosure.LocIncomplete
  );
}

function calculateAiSpend(
  input: BranchListMetricInput,
  window: BranchMetricWindow,
  publishKnowableZero = false
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  const fold = foldAiSpendCost(input, window);
  const {
    total,
    included,
    completeCoverage,
    rangeHoldsNoQualifyingEvidence,
    windowHoldsUnpricedEvents,
  } = fold;
  if (
    included === 0 &&
    !(
      completeCoverage ||
      windowHoldsUnpricedEvents ||
      (publishKnowableZero && rangeHoldsNoQualifyingEvidence)
    )
  ) {
    return unavailable();
  }
  return completeCoverage
    ? complete(total)
    : partial(
        total,
        undefined,
        undefined,
        BranchMetricDisclosure.CostIncomplete
      );
}

function foldAiSpendCost(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): AiSpendFold {
  const facts = input.costFacts ?? input.aiSpendFacts;
  if (!facts) {
    return NO_AI_SPEND_FACTS;
  }
  return input.cohortSize === 0 && input.populationObserved === true
    ? EMPTY_COHORT_AI_SPEND
    : aiSpendFromFacts(facts, window);
}

type AiSpendFold = {
  total: number;
  included: number;
  completeCoverage: boolean;
  rangeHoldsNoQualifyingEvidence: boolean;
  windowHoldsUnpricedEvents: boolean;
};

const NO_AI_SPEND_FACTS: AiSpendFold = {
  total: 0,
  included: 0,
  completeCoverage: false,
  rangeHoldsNoQualifyingEvidence: false,
  windowHoldsUnpricedEvents: false,
};

const EMPTY_COHORT_AI_SPEND: AiSpendFold = {
  total: 0,
  included: 0,
  completeCoverage: true,
  rangeHoldsNoQualifyingEvidence: true,
  windowHoldsUnpricedEvents: false,
};

function aiSpendFromFacts(
  facts: BranchMetricCostFacts,
  window: BranchMetricWindow
): AiSpendFold {
  const windowFacts = facts.windows.get(branchMetricWindowKey(window));
  if (!windowFacts) {
    return NO_AI_SPEND_FACTS;
  }
  const completeCoverage =
    facts.cohortHoldsEvents && windowFacts.unusable === 0;
  return {
    total: windowFacts.spendUsd,
    included: windowFacts.included,
    completeCoverage,
    rangeHoldsNoQualifyingEvidence:
      completeCoverage && windowFacts.included === 0,
    windowHoldsUnpricedEvents: windowFacts.unusable > 0,
  };
}

function metricValue(
  current: BranchMetricResult<number>,
  prior: BranchMetricResult<number> | undefined,
  windows: AdjacentBranchMetricWindows,
  series?: BranchMetricSeries
): BranchListMetricValue {
  const shape = series === undefined ? {} : { series };
  if (!windows.prior || prior === undefined) {
    return { current, ...shape };
  }
  if (windows.label === BranchMetricComparisonLabel.AllTime) {
    return { current, ...shape };
  }
  return {
    current,
    ...shape,
    comparison: buildBranchMetricComparison(
      windows.label,
      windows.prior,
      current,
      prior
    ),
  };
}

function noCostEvidence(coverageComplete: boolean): BranchMetricResult<number> {
  return coverageComplete ? noData() : unavailable();
}

function locEvidenceFallsInWindow(
  occurredAt: string | null,
  window: BranchMetricWindow
): boolean {
  if (occurredAt === null) {
    return window.startAt === null;
  }
  return isTimestampInBranchMetricWindow(occurredAt, window);
}

function locCoverageIsComplete(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): boolean {
  const gaps = input.locCoverageGaps ?? [];
  if (gaps.some((gap) => locGapAffectsWindow(gap, window))) {
    return false;
  }
  if (input.locCoverageComplete === false && gaps.length === 0) {
    return false;
  }
  if (gaps.length > 0) {
    return true;
  }
  return (
    input.locCoverageComplete ??
    input.locCompleteBranchIds.length === input.cohortSize
  );
}

function locGapAffectsWindow(
  gap: BranchMetricLocCoverageGap,
  window: BranchMetricWindow
): boolean {
  if (gap.affectsUntil == null) {
    return locEvidenceAffectsWindow(gap.occurredAt, window);
  }
  return branchMetricWindowOverlapsInterval(
    gap.occurredAt,
    gap.affectsUntil,
    window
  );
}

function parseTimestamp(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const timestamp = parseInstantMs(value);
  return Number.isNaN(timestamp) ? null : timestamp;
}

function calculateWindowScopedMetrics(
  input: BranchListMetricInput,
  windows: AdjacentBranchMetricWindows
): BranchListWindowScopedMetrics {
  const current = windowScopedResults(input, windows.current, false);
  const prior = windows.prior
    ? windowScopedResults(input, windows.prior, true)
    : null;
  return {
    activeBranches: metricValue(
      current.activeBranches,
      prior?.activeBranches,
      windows
    ),
    aiSpendUsd: metricValue(current.aiSpendUsd, prior?.aiSpendUsd, windows),
  };
}

function windowScopedResults(
  input: BranchListMetricInput,
  window: BranchMetricWindow,
  prior: boolean
): Pick<WindowMetrics, "activeBranches" | "aiSpendUsd"> {
  if (input.cohortCoverageComplete === false) {
    return {
      activeBranches: unavailable(),
      aiSpendUsd: unavailable(),
    };
  }
  return {
    activeBranches: calculateActiveBranches(input, prior, window),
    aiSpendUsd: calculateAiSpend(input, window, true),
  };
}

function calculateCanonicalLocPerDollar(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  const cost = input.canonicalEstimatedCostUsd;
  if (!(typeof cost === "number" && Number.isFinite(cost) && cost >= 0)) {
    return unavailable();
  }
  const locEvidence = reconcilePublicationLoc(input.locContributions);
  const windowedLoc = locEvidence.values.filter((contribution) =>
    locEvidenceFallsInWindow(contribution.occurredAt, window)
  );
  const locCoverageComplete =
    locCoverageIsComplete(input, window) &&
    !(locEvidence.conflicted || locEvidence.malformed) &&
    locEvidence.values.every((contribution) =>
      timestampIsTrustworthy(contribution.occurredAt)
    );
  if (cost === 0) {
    return locCoverageComplete ? notApplicable() : unavailable();
  }
  if (windowedLoc.length === 0 && !locCoverageComplete) {
    return unavailable();
  }
  const value = locPerDollarFromPopulation({
    lines: sumBranchPublicationLoc(windowedLoc),
    cost,
    coverageComplete: true,
  });
  if (value === null) {
    return unavailable();
  }
  return locCoverageComplete
    ? complete(value)
    : partial(
        value,
        undefined,
        undefined,
        BranchMetricDisclosure.LocIncomplete
      );
}

function canonicalLocPerDollarResult(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  if (input.cohortCoverageComplete === false) {
    return unavailable();
  }
  return input.costFacts
    ? calculatePushedLocPerDollar(input, window)
    : calculateCanonicalLocPerDollar(input, window);
}

function calculateTotalLocPushed(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  if (
    !(input.pushCaptureObserved ?? hasPushedLocEvidence(input.locContributions))
  ) {
    return unavailable();
  }
  const pushSource = input.capturedPushContributions ?? input.locContributions;
  const evidence = reconcilePublicationLoc(pushSource);
  const pushedIdentities = memoizedPushedChangeIdentities(pushSource);
  const pushed = evidence.values.filter((contribution) =>
    pushedIdentities.has(contribution.changeIdentity)
  );
  if (pushed.length === 0 && input.pushCaptureObserved === undefined) {
    return unavailable();
  }
  const windowed = pushed.filter((contribution) =>
    locEvidenceFallsInWindow(contribution.occurredAt, window)
  );
  const value = sumBranchPublicationLoc(windowed);
  const coverageComplete =
    locCoverageIsComplete(input, window) &&
    pushedLocEvidenceIsComplete(input.locContributions, (contribution) =>
      locEvidenceAffectsWindow(contribution.occurredAt, window)
    ) &&
    !(evidence.conflicted || evidence.malformed) &&
    pushed.every((contribution) =>
      timestampIsTrustworthy(contribution.occurredAt)
    );
  return coverageComplete
    ? complete(value)
    : partial(
        value,
        undefined,
        undefined,
        BranchMetricDisclosure.PushedLocIncomplete
      );
}

function calculatePushedLocPerDollar(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  const lines = calculateTotalLocPushed(input, window);
  if (
    lines.state !== BranchMetricAvailability.Complete &&
    lines.state !== BranchMetricAvailability.Partial
  ) {
    return lines;
  }
  const cost = foldAiSpendCost(input, window);
  if (!(Number.isFinite(cost.total) && cost.total > 0)) {
    return cost.completeCoverage ? notApplicable() : unavailable();
  }
  const value = locPerDollarFromPopulation({
    lines: lines.value,
    cost: cost.total,
    coverageComplete: true,
  });
  if (value === null) {
    return unavailable();
  }
  if (
    lines.state === BranchMetricAvailability.Complete &&
    cost.completeCoverage
  ) {
    return complete(value);
  }
  return partial(
    value,
    undefined,
    undefined,
    lines.state === BranchMetricAvailability.Partial
      ? BranchMetricDisclosure.PushedLocIncomplete
      : BranchMetricDisclosure.CostIncomplete
  );
}
