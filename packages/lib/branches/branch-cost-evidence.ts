import type { BranchMetricWindow } from "@repo/api/src/types/branch-metrics";
import {
  isTimestampInBranchMetricWindow,
  timestampIsTrustworthy,
} from "./branch-metric-windows";

export type BranchCostCoverageInput = {
  cohortSize: number;
  costCompleteBranchIds: readonly string[];
};

export type BranchMetricCostContribution = {
  sourceEventId: string;
  branchId: string;
  sessionId: string;
  occurredAt: string | null;
  costUsd: number | null;
  qualifyingBranchCount: number | null;
};
export type AllocatedCost = {
  total: number;
  included: number;
  conflicted: boolean;
  malformed: boolean;
};
export function reconcileAllocatedCost(
  contributions: readonly BranchMetricCostContribution[],
  window: BranchMetricWindow
): AllocatedCost {
  const identified = groupCostContributionsBySessionEvent(contributions);
  const groups = identified.groups;
  let malformed = identified.malformed;
  let total = 0;
  let included = 0;
  let conflicted = false;
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) {
      continue;
    }
    const core = costCore(first);
    if (group.some((item) => costCore(item) !== core)) {
      conflicted = true;
      continue;
    }
    if (!timestampIsTrustworthy(first.occurredAt)) {
      malformed = true;
      continue;
    }
    if (!evidenceFallsInWindow(first.occurredAt, window)) {
      continue;
    }
    if (!allocatedCostGroupIsReadable(group)) {
      malformed = true;
      continue;
    }
    const [readable] = group;
    const scopedBranchCount = new Set(group.map((item) => item.branchId)).size;
    if (scopedBranchCount > readable.qualifyingBranchCount) {
      conflicted = true;
      continue;
    }
    total +=
      readable.costUsd * (scopedBranchCount / readable.qualifyingBranchCount);
    included += 1;
  }
  return { total, included, conflicted, malformed };
}
function groupCostContributionsBySessionEvent(
  contributions: readonly BranchMetricCostContribution[]
): {
  groups: Map<string, BranchMetricCostContribution[]>;
  malformed: boolean;
} {
  const groups = new Map<string, BranchMetricCostContribution[]>();
  let malformed = false;
  for (const contribution of contributions) {
    if (
      contribution.sessionId.trim().length === 0 ||
      contribution.sourceEventId.trim().length === 0 ||
      contribution.branchId.trim().length === 0
    ) {
      malformed = true;
      continue;
    }
    const key = `${contribution.sessionId}\u0000${contribution.sourceEventId}`;
    const group = groups.get(key) ?? [];
    group.push(contribution);
    groups.set(key, group);
  }
  return { groups, malformed };
}
type ReadableCostGroup = readonly [
  ReadableCostContribution,
  ...ReadableCostContribution[],
];
type ReadableCostContribution = BranchMetricCostContribution & {
  costUsd: number;
  qualifyingBranchCount: number;
};
function allocatedCostGroupIsReadable(
  group: readonly BranchMetricCostContribution[]
): group is ReadableCostGroup {
  return (
    group.length > 0 &&
    group.every(
      (item) =>
        isValidNonnegative(item.costUsd) &&
        isValidDivisor(item.qualifyingBranchCount)
    )
  );
}
function costCore(contribution: BranchMetricCostContribution): string {
  return JSON.stringify({
    sessionId: contribution.sessionId,
    sourceEventId: contribution.sourceEventId,
    occurredAt: contribution.occurredAt,
    costUsd: contribution.costUsd,
    qualifyingBranchCount: contribution.qualifyingBranchCount,
  });
}
export function evidenceFallsInWindow(
  occurredAt: string | null,
  window: BranchMetricWindow
): boolean {
  if (occurredAt === null) {
    return false;
  }
  return isTimestampInBranchMetricWindow(occurredAt, window);
}
export function isValidNonnegative(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0;
}
export function isValidDivisor(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value > 0;
}
export function costCoverageFlagHolds(input: BranchCostCoverageInput): boolean {
  return input.costCompleteBranchIds.length === input.cohortSize;
}
export function costEvidenceIsComplete(
  coverageFlagHolds: boolean,
  evidence: AllocatedCost
): boolean {
  return coverageFlagHolds && !(evidence.conflicted || evidence.malformed);
}
