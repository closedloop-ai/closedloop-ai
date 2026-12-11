import type { BranchAssociatedPullRequestCollection } from "@repo/api/src/types/branch-associated-pull-request";
import { isUnobservedPullRequest } from "@repo/api/src/types/branch-associated-pull-request";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import type { BranchPhasePullRequestCycle } from "./branch-phase-attribution";

export type BranchPhaseLifecycleInput = {
  pullRequestCycles: BranchPhasePullRequestCycle[];
  ambiguousWriteAfter: string[];
};

export function branchPhaseLifecycleFromAssociatedPullRequests(
  collection: BranchAssociatedPullRequestCollection | undefined
): BranchPhaseLifecycleInput {
  const pullRequestCycles: BranchPhasePullRequestCycle[] = [];
  const ambiguousWriteAfter: string[] = [];
  for (const pullRequest of collection?.items ?? []) {
    if (isUnobservedPullRequest(pullRequest)) {
      continue;
    }
    const hasFoldedReopen =
      pullRequest.state === GitHubPRState.Open && pullRequest.closedAt !== null;
    pullRequestCycles.push({
      pullRequestId: pullRequest.id,
      openedAt: pullRequest.openedAt,
      terminalAt: hasFoldedReopen
        ? pullRequest.closedAt
        : (pullRequest.mergedAt ?? pullRequest.closedAt),
    });
    if (hasFoldedReopen && pullRequest.closedAt) {
      ambiguousWriteAfter.push(pullRequest.closedAt);
    }
  }
  return { pullRequestCycles, ambiguousWriteAfter };
}
