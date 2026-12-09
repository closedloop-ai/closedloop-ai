import type { BranchAssociatedPullRequestCollection } from "@repo/api/src/types/branch-associated-pull-request";
import { BranchAssociatedPullRequestCompletenessState } from "@repo/api/src/types/branch-associated-pull-request";

export const BRANCH_OUTCOME_BREAKDOWN_TITLE = "Outcome breakdown";

export const BRANCH_PULL_REQUEST_HISTORY_UNAVAILABLE =
  "Pull request history isn't available yet.";

export function branchPullRequestCycleAbsence(
  collection: BranchAssociatedPullRequestCollection | undefined,
  hasSelectedPullRequest: boolean
): { detail: string; label: string } | null {
  if (hasSelectedPullRequest || (collection?.selectedId ?? null) !== null) {
    return null;
  }
  if ((collection?.items.length ?? 0) > 0) {
    return {
      detail: "Select a pull request to see this.",
      label: "No PR selected",
    };
  }
  if (
    collection?.completeness.state ===
    BranchAssociatedPullRequestCompletenessState.Complete
  ) {
    return { detail: "This branch has no pull request.", label: "N/A" };
  }
  return {
    detail: BRANCH_PULL_REQUEST_HISTORY_UNAVAILABLE,
    label: "Unavailable",
  };
}

export const BRANCH_OUTCOME_EVIDENCE_ABSENT =
  "Selected-cycle outcome evidence is unavailable or not applicable.";

export const BRANCH_PULL_REQUEST_UNCONFIRMED_LABEL = "Unconfirmed";

export const BRANCH_PULL_REQUEST_UNCONFIRMED_EXPLANATION =
  "GitHub hasn't reported this pull request's state yet.";

export const BRANCH_PULL_REQUEST_UNCONFIRMED_SELECTED =
  "GitHub hasn't reported this pull request's state yet, so the details below may be unavailable.";

export const BRANCH_OUTCOME_EVIDENCE_INCOMPLETE_FOOTNOTE =
  "* Calculated from available selected-cycle evidence.";

export const BRANCH_OUTCOME_EVIDENCE_CAPPED_FOOTNOTE =
  "* Calculated from selected-cycle evidence up to a read limit; evidence past it is not included.";

export const BRANCH_OUTCOME_IDLE_UNAVAILABLE_SUMMARY = "idle unavailable";

export const BRANCH_OUTCOME_IDLE_UNAVAILABLE_FOOTNOTE =
  "Idle evidence is unavailable.";

export const BRANCH_PULL_REQUEST_DRAFT_LABEL = "Draft";

export const BRANCH_NO_PULL_REQUEST_OPENED =
  "No pull request opened yet — a description is captured once a PR is raised.";
