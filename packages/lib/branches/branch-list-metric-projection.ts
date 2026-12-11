import { BranchStatus } from "@repo/api/src/types/branch";
import {
  type BranchListMetricBundle,
  BranchMetricPeriod,
  BranchMetricTerminalStatus,
  type BranchMetricTerminalStatus as MetricTerminalStatus,
} from "@repo/api/src/types/branch-metrics";
import { listQueryWindowBoundMs } from "@repo/api/src/types/list-query-ordering-semantics";
import type { BranchMetricCostFacts } from "./branch-cost-facts";
import type { BranchPenseroPointsInput } from "./branch-detail-pensero-points";
import {
  type BranchListMetricInput,
  type BranchMetricActivityEvidence,
  type BranchMetricCostContribution,
  type BranchMetricLocContribution,
  type BranchMetricPullRequestCoverageGap,
  type BranchMetricPullRequestEvidence,
  type BranchMetricStatusSnapshot,
  calculateBranchListMetrics,
} from "./branch-list-metrics";
import {
  type AdjacentBranchMetricWindows,
  buildAdjacentBranchMetricWindows,
} from "./branch-metric-windows";
import type { BranchMetricLocCoverageGap } from "./branch-publication-loc";
import type { BranchMetricPullRequestFacts } from "./branch-pull-request-metrics";

const DAY_MS = 24 * 60 * 60 * 1000;
const START_ONLY_PERIOD_TOLERANCE_MS = 5 * 60 * 1000;
const OFFSET_SHIFT_STEP_MS = 15 * 60 * 1000;
const MAX_OFFSET_SHIFT_MS = 2 * 60 * 60 * 1000;
const branchMetricPeriodDays: Record<
  Exclude<BranchMetricPeriod, "all">,
  number
> = {
  [BranchMetricPeriod.SevenDays]: 7,
  [BranchMetricPeriod.ThirtyDays]: 30,
  [BranchMetricPeriod.SixtyDays]: 60,
  [BranchMetricPeriod.NinetyDays]: 90,
};

export type CanonicalBranchMetricRow = {
  id: string;
  status: BranchStatus | MetricTerminalStatus;
  lastActivityAt: string | null;
  deleted?: boolean;
};

export type CanonicalBranchListMetricProjectionInput = {
  branches: readonly CanonicalBranchMetricRow[];
  pullRequests?: readonly BranchMetricPullRequestEvidence[];
  pullRequestCoverageComplete?: boolean;
  pullRequestCoverageGaps?: readonly BranchMetricPullRequestCoverageGap[];
  pullRequestFacts?: BranchMetricPullRequestFacts;
  cohortCoverageComplete?: boolean;
  startDate?: string | Date;
  endDate?: string | Date;
  now: Date;
  lastActiveEvents?: readonly BranchMetricActivityEvidence[];
  lastActiveCoverageComplete?: boolean;
  locContributions?: readonly BranchMetricLocContribution[];
  locCoverageGaps?: readonly BranchMetricLocCoverageGap[];
  locCoverageComplete?: boolean;
  locCompleteBranchIds?: readonly string[];
  pushCaptureObserved?: boolean;
  populationObserved?: boolean;
  capturedPushContributions?: readonly BranchMetricLocContribution[];
  costContributions?: readonly BranchMetricCostContribution[];
  costCompleteBranchIds?: readonly string[];
  locPerDollarCostContributions?: readonly BranchMetricCostContribution[];
  locPerDollarQualifyingSessionIds?: readonly string[];
  locPerDollarCostCoverageComplete?: boolean;
  canonicalEstimatedCostUsd?: number;
  costFacts?: BranchMetricCostFacts;
  aiSpendFacts?: BranchMetricCostFacts;
  penseroPoints?: BranchPenseroPointsInput | null;
  statusSnapshots?: readonly BranchMetricStatusSnapshot[];
};

export type CanonicalBranchMetricWindowInput = Pick<
  CanonicalBranchListMetricProjectionInput,
  "startDate" | "endDate" | "now"
>;

export function projectCanonicalBranchListMetrics(
  input: CanonicalBranchListMetricProjectionInput
): BranchListMetricBundle {
  const requestedEnd = validDate(input.endDate);
  const windows = resolveCanonicalBranchMetricWindows(input);
  const currentStatusIsHistorical =
    requestedEnd !== null &&
    input.now.getTime() - requestedEnd.getTime() >
      START_ONLY_PERIOD_TOLERANCE_MS;
  return calculateBranchListMetrics(
    {
      cohortSize: input.branches.length,
      ...(input.cohortCoverageComplete === undefined
        ? {}
        : { cohortCoverageComplete: input.cohortCoverageComplete }),
      lastActiveEvents:
        input.lastActiveEvents ??
        input.branches.map((branch) => ({
          sourceEventId: branch.id,
          occurredAt: branch.lastActivityAt,
        })),
      lastActiveCoverageComplete:
        input.lastActiveCoverageComplete ??
        input.branches.every((branch) => branch.lastActivityAt !== null),
      ...statusSnapshotFields(input, currentStatusIsHistorical),
      evaluationNow: input.now.toISOString(),
      locContributions: input.locContributions ?? [],
      ...(input.locCoverageGaps === undefined
        ? {}
        : { locCoverageGaps: input.locCoverageGaps }),
      ...(input.locCoverageComplete === undefined
        ? {}
        : { locCoverageComplete: input.locCoverageComplete }),
      locCompleteBranchIds: input.locCompleteBranchIds ?? [],
      ...corpusObservationFields(input),
      ...pullRequestFields(input),
      costContributions: input.costContributions ?? [],
      costCompleteBranchIds: input.costCompleteBranchIds ?? [],
      ...(input.locPerDollarCostContributions === undefined
        ? {}
        : {
            locPerDollarCostContributions: input.locPerDollarCostContributions,
          }),
      ...(input.locPerDollarQualifyingSessionIds === undefined
        ? {}
        : {
            locPerDollarQualifyingSessionIds:
              input.locPerDollarQualifyingSessionIds,
          }),
      ...(input.locPerDollarCostCoverageComplete === undefined
        ? {}
        : {
            locPerDollarCostCoverageComplete:
              input.locPerDollarCostCoverageComplete,
          }),
      ...(input.costFacts === undefined ? {} : { costFacts: input.costFacts }),
      ...(input.aiSpendFacts === undefined
        ? {}
        : { aiSpendFacts: input.aiSpendFacts }),
      ...(input.penseroPoints ? { penseroPoints: input.penseroPoints } : {}),
      ...(input.canonicalEstimatedCostUsd === undefined
        ? {}
        : { canonicalEstimatedCostUsd: input.canonicalEstimatedCostUsd }),
    },
    windows
  );
}

export function resolveCanonicalBranchMetricWindows(
  input: CanonicalBranchMetricWindowInput
): AdjacentBranchMetricWindows {
  const requestedEnd = validDate(input.endDate);
  const start = validDate(input.startDate);
  const period = branchMetricPeriodForRange(
    input.startDate,
    requestedEnd ?? input.now,
    requestedEnd === null
  );
  const end =
    normalizeInclusiveEnd(start, requestedEnd, period) ??
    boundedEndFromStart(start, period) ??
    input.now;
  const windows = buildAdjacentBranchMetricWindows(
    period,
    end,
    input.now,
    start ?? undefined
  );
  return period === BranchMetricPeriod.All && start !== null
    ? {
        ...windows,
        requested: { startAt: start.toISOString(), endAt: end.toISOString() },
      }
    : windows;
}

export function branchMetricPeriodForRange(
  startDate?: string | Date,
  endDate?: string | Date,
  allowStartOnlyTolerance = false
): BranchMetricPeriod {
  const start = validDate(startDate);
  if (start === null) {
    return BranchMetricPeriod.All;
  }
  const end = validDate(endDate);
  if (end === null) {
    return BranchMetricPeriod.All;
  }
  if (matchesPeriod(start, end, 7, allowStartOnlyTolerance)) {
    return BranchMetricPeriod.SevenDays;
  }
  if (matchesPeriod(start, end, 30, allowStartOnlyTolerance)) {
    return BranchMetricPeriod.ThirtyDays;
  }
  if (matchesPeriod(start, end, 60, allowStartOnlyTolerance)) {
    return BranchMetricPeriod.SixtyDays;
  }
  if (matchesPeriod(start, end, 90, allowStartOnlyTolerance)) {
    return BranchMetricPeriod.NinetyDays;
  }
  return BranchMetricPeriod.All;
}

function matchesPeriod(
  start: Date,
  end: Date,
  days: number,
  allowTolerance: boolean
): boolean {
  const durationMs = end.getTime() - start.getTime();
  const exactDurationMs = days * DAY_MS;
  const difference = Math.abs(durationMs - exactDurationMs);
  if (difference === 0 || durationMs === exactDurationMs - 1) {
    return true;
  }
  if (isCivilOffsetShift(durationMs - (exactDurationMs - 1))) {
    return true;
  }
  if (!allowTolerance) {
    return false;
  }
  if (difference <= START_ONLY_PERIOD_TOLERANCE_MS) {
    return true;
  }
  return (
    isUtcMidnight(start) &&
    durationMs >= (days - 1) * DAY_MS &&
    durationMs < exactDurationMs
  );
}

function normalizeInclusiveEnd(
  start: Date | null,
  end: Date | null,
  period: BranchMetricPeriod
): Date | null {
  if (start === null || end === null || period === BranchMetricPeriod.All) {
    return end;
  }
  const durationMs = end.getTime() - start.getTime();
  const periodDays = daysForPeriod(period);
  if (durationMs === periodDays * DAY_MS - 1) {
    return new Date(end.getTime() + 1);
  }
  return isLastMillisecondOfMinute(end) ? new Date(end.getTime() + 1) : end;
}

function boundedEndFromStart(
  start: Date | null,
  period: BranchMetricPeriod
): Date | null {
  if (start === null || period === BranchMetricPeriod.All) {
    return null;
  }
  return new Date(start.getTime() + daysForPeriod(period) * DAY_MS);
}

function daysForPeriod(period: Exclude<BranchMetricPeriod, "all">): number {
  return branchMetricPeriodDays[period];
}

function isUtcMidnight(date: Date): boolean {
  return (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  );
}

function currentActiveFor(
  branch: CanonicalBranchMetricRow,
  currentStatusIsHistorical: boolean
): boolean | null {
  if (currentStatusIsHistorical) {
    return null;
  }
  return branch.deleted === true ? false : isActiveStatus(branch.status);
}

function isActiveStatus(
  status: BranchStatus | MetricTerminalStatus
): boolean | null {
  if (
    status === BranchStatus.Merged ||
    status === BranchStatus.Closed ||
    status === BranchMetricTerminalStatus.Canceled
  ) {
    return false;
  }
  if (
    status === BranchStatus.Open ||
    status === BranchStatus.Draft ||
    status === BranchStatus.Review ||
    status === BranchStatus.Blocked
  ) {
    return true;
  }
  return null;
}

function validDate(value: string | Date | undefined): Date | null {
  if (typeof value === "string") {
    const ms = listQueryWindowBoundMs(value);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  return null;
}

function isCivilOffsetShift(differenceMs: number): boolean {
  const shiftMs = Math.abs(differenceMs);
  return (
    shiftMs > 0 &&
    shiftMs <= MAX_OFFSET_SHIFT_MS &&
    shiftMs % OFFSET_SHIFT_STEP_MS === 0
  );
}

function isLastMillisecondOfMinute(date: Date): boolean {
  return date.getUTCSeconds() === 59 && date.getUTCMilliseconds() === 999;
}

function pullRequestFields(
  input: CanonicalBranchListMetricProjectionInput
): Pick<
  BranchListMetricInput,
  | "pullRequests"
  | "pullRequestCoverageComplete"
  | "pullRequestCoverageGaps"
  | "pullRequestFacts"
> {
  return {
    ...(input.pullRequests === undefined
      ? {}
      : { pullRequests: input.pullRequests }),
    ...(input.pullRequestCoverageComplete === undefined
      ? {}
      : { pullRequestCoverageComplete: input.pullRequestCoverageComplete }),
    ...(input.pullRequestCoverageGaps === undefined
      ? {}
      : { pullRequestCoverageGaps: input.pullRequestCoverageGaps }),
    ...(input.pullRequestFacts === undefined
      ? {}
      : { pullRequestFacts: input.pullRequestFacts }),
  };
}

function statusSnapshotFields(
  input: CanonicalBranchListMetricProjectionInput,
  currentStatusIsHistorical: boolean
): Pick<
  BranchListMetricInput,
  "statusSnapshots" | "currentStatusIsHistorical"
> {
  if (input.statusSnapshots) {
    return { statusSnapshots: input.statusSnapshots };
  }
  return {
    statusSnapshots: input.branches.map((branch) => ({
      branchId: branch.id,
      currentActive: currentActiveFor(branch, currentStatusIsHistorical),
      priorActive: null,
      lastActivityAt: branch.lastActivityAt,
    })),
    ...(currentStatusIsHistorical ? { currentStatusIsHistorical } : {}),
  };
}

function corpusObservationFields(
  input: CanonicalBranchListMetricProjectionInput
): Pick<
  BranchListMetricInput,
  "pushCaptureObserved" | "populationObserved" | "capturedPushContributions"
> {
  return {
    ...(input.pushCaptureObserved === undefined
      ? {}
      : { pushCaptureObserved: input.pushCaptureObserved }),
    ...(input.populationObserved === undefined
      ? {}
      : { populationObserved: input.populationObserved }),
    ...(input.capturedPushContributions === undefined
      ? {}
      : { capturedPushContributions: input.capturedPushContributions }),
  };
}
