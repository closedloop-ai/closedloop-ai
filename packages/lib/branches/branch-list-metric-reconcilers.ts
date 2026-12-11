import { resolveMergedPullRequestTwins } from "../pull-requests/merged-pr-twin-resolution";
import type {
  BranchMetricPullRequestEvidence,
  BranchMetricStatusSnapshot,
} from "./branch-list-metrics";
import {
  memoizePerEvidenceArray,
  type ReconciledEvidence,
  reconcileByIdentity,
} from "./branch-metric-evidence-reconciliation";
import {
  type BranchMetricLocContribution,
  reconcileBranchPublicationLoc,
} from "./branch-publication-loc";
import { pushedChangeIdentities } from "./branch-pushed-loc";

export const reconcilePublicationLoc = memoizePerEvidenceArray(
  (contributions: readonly BranchMetricLocContribution[]) =>
    reconcileBranchPublicationLoc(contributions)
);

export const memoizedPushedChangeIdentities = memoizePerEvidenceArray(
  (contributions: readonly BranchMetricLocContribution[]) =>
    pushedChangeIdentities(contributions)
);

export const reconcileStatusSnapshots = memoizePerEvidenceArray(
  (
    snapshots: readonly BranchMetricStatusSnapshot[]
  ): ReconciledEvidence<BranchMetricStatusSnapshot> =>
    reconcileByIdentity(snapshots, (snapshot) => snapshot.branchId)
);

export const reconcilePullRequests = memoizePerEvidenceArray(
  (
    pullRequests: readonly BranchMetricPullRequestEvidence[]
  ): ReconciledEvidence<BranchMetricPullRequestEvidence> => {
    const byIdentity = new Map<string, BranchMetricPullRequestEvidence[]>();
    let conflicted = false;
    for (const pullRequest of pullRequests) {
      if (!pullRequest.identity) {
        conflicted = true;
        continue;
      }
      const claimants = byIdentity.get(pullRequest.identity);
      if (claimants) {
        claimants.push(pullRequest);
        continue;
      }
      byIdentity.set(pullRequest.identity, [pullRequest]);
    }
    const values: BranchMetricPullRequestEvidence[] = [];
    for (const claimants of byIdentity.values()) {
      if (lifecycleAgrees(claimants)) {
        const resolution = resolveMergedPullRequestTwins(
          claimants,
          (pullRequest) => pullRequest.identity
        );
        if (resolution.unsettledDisagreementCount > 0) {
          conflicted = true;
        }
        values.push(...resolution.values);
        continue;
      }
      conflicted = true;
    }
    return { values, conflicted };
  }
);

function lifecycleAgrees(
  claimants: readonly BranchMetricPullRequestEvidence[]
): boolean {
  const [first, ...rest] = claimants;
  if (!first) {
    return true;
  }
  return rest.every(
    (pullRequest) =>
      pullRequest.mergedAt === first.mergedAt &&
      pullRequest.closedAt === first.closedAt
  );
}
