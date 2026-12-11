import type {
  BranchPrState,
  BranchRow,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  BranchAssociatedPullRequestProvenance,
  type BranchAssociatedPullRequestSelection,
  observedPullRequestState,
  selectBranchAssociatedPullRequests,
} from "@repo/api/src/types/branch-associated-pull-request";
import type { ReviewDecision } from "@repo/api/src/types/branch-checks";
import { deriveBranchMergedState } from "@repo/api/src/types/branch-merged-state";
import { toBranchStatus } from "@repo/api/src/types/branch-status-derivation";
import { GitHubPRState } from "@repo/api/src/types/github";
import type { BranchPrRow } from "../database/branch-reads.js";

export type DesktopAssociatedPullRequestCandidate = Omit<
  BranchPrRow,
  "state"
> & {
  repositoryFullName: string | null;
  number: number | null;
  url: string | null;
  state: BranchPrState | null;
  reviewDecision: ReviewDecision | null;
  lifecycleObserved?: boolean;
};

export function desktopAssociatedPullRequestCandidates(
  rows: readonly BranchPrRow[]
): DesktopAssociatedPullRequestCandidate[] {
  return rows.map((row) => {
    const derivedState = deriveDesktopPrState(row);
    return {
      ...row,
      repositoryFullName: row.repoFullName,
      number: row.prNumber,
      url: row.prUrl,
      state: derivedState ?? GitHubPRState.Open,
      ...(derivedState === null ? { lifecycleObserved: false } : {}),
      reviewDecision: null,
    };
  });
}

export function projectDesktopBranchAssociatedPullRequests(
  rows: readonly BranchPrRow[]
): BranchAssociatedPullRequestSelection<DesktopAssociatedPullRequestCandidate> {
  return selectBranchAssociatedPullRequests(
    desktopAssociatedPullRequestCandidates(rows),
    BranchAssociatedPullRequestProvenance.PersistedDesktop
  );
}

export function statusForSelectedDesktopPullRequest(
  selected: DesktopAssociatedPullRequestCandidate | null
): BranchStatus {
  const state = observedPullRequestState(selected);
  const hasObservedPr = state !== null;
  return toBranchStatus(
    null,
    state,
    hasObservedPr && selected?.isDraft === true,
    deriveBranchMergedState({
      connectedPrState: state,
      connectedMergedAt: hasObservedPr ? (selected?.mergedAt ?? null) : null,
      hasConnectedPrEvidence: hasObservedPr,
    })
  );
}

export function deriveDesktopPrState(pr: BranchPrRow): BranchPrState | null {
  const state = pr.state?.toLowerCase() ?? null;
  if (pr.mergedAt != null || state === "merged") {
    return GitHubPRState.Merged;
  }
  if (state === "closed") {
    return GitHubPRState.Closed;
  }
  if (state === "open") {
    return GitHubPRState.Open;
  }
  return null;
}

export function hasMultipleValidPullRequestNumbers(
  rows: readonly Pick<BranchPrRow, "prNumber">[]
): boolean {
  return (
    new Set(
      rows
        .map(({ prNumber }) => prNumber)
        .filter(
          (prNumber): prNumber is number =>
            Number.isInteger(prNumber) && (prNumber ?? 0) > 0
        )
    ).size > 1
  );
}

export function selectedDesktopPullRequestFields(
  selected: DesktopAssociatedPullRequestCandidate | null
): Pick<
  BranchRow,
  "prNumber" | "prState" | "prTitle" | "prUrl" | "reviewDecision"
> {
  return {
    prNumber: selected?.prNumber ?? null,
    prState: observedPullRequestState(selected),
    prTitle: selected?.title ?? null,
    prUrl: selected?.prUrl ?? null,
    reviewDecision: selected?.reviewDecision ?? null,
  };
}
