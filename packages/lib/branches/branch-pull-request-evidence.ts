import type { BranchMetricWindow } from "@repo/api/src/types/branch-metrics";
import type {
  BranchListMetricInput,
  BranchMetricPullRequestEvidence,
} from "./branch-list-metrics";
import {
  isTimestampInBranchMetricWindow,
  locEvidenceAffectsWindow,
} from "./branch-metric-windows";

export function pullRequestMergedInWindow(
  pullRequest: BranchMetricPullRequestEvidence,
  window: BranchMetricWindow
): boolean {
  return isTimestampInBranchMetricWindow(pullRequest.mergedAt, window);
}

export function pullRequestClosedUnmergedInWindow(
  pullRequest: BranchMetricPullRequestEvidence,
  window: BranchMetricWindow
): boolean {
  return (
    pullRequest.mergedAt === null &&
    isTimestampInBranchMetricWindow(pullRequest.closedAt, window)
  );
}

export function decidedPullRequestIdentityCount(
  pullRequests: readonly BranchMetricPullRequestEvidence[],
  window: BranchMetricWindow
): number {
  const identities = new Set<string>();
  for (const pullRequest of pullRequests) {
    if (
      pullRequest.identity &&
      (pullRequestMergedInWindow(pullRequest, window) ||
        pullRequestClosedUnmergedInWindow(pullRequest, window))
    ) {
      identities.add(pullRequest.identity);
    }
  }
  return identities.size;
}

export function pullRequestCoverageIsComplete(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): boolean {
  const gaps = input.pullRequestCoverageGaps;
  if (gaps === undefined) {
    return input.pullRequestCoverageComplete === true;
  }
  return !gaps.some((gap) => locEvidenceAffectsWindow(gap.occurredAt, window));
}
