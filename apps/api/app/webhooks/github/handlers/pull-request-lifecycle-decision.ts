import type { PullRequest } from "@octokit/webhooks-types";
import { GitHubPRState } from "@repo/api/src/types/github";

export type LifecyclePrState = {
  currentPullRequestDetailId: string | null;
  pullRequestDetailId: string | null;
  prState: GitHubPRState | null;
  isDraft: boolean | null;
  closedAt: Date | null;
  mergedAt: Date | null;
  headSha: string | null;
  hasBranchArtifact: boolean;
};

export type LifecycleDecision =
  | { apply: true }
  | { apply: false; reason: string };

export function pullRequestState(pullRequest: PullRequest): GitHubPRState {
  if (pullRequest.state === "closed") {
    return pullRequest.merged ? GitHubPRState.Merged : GitHubPRState.Closed;
  }
  return GitHubPRState.Open;
}

export function shouldApplyCurrentBranchPrEvent(
  existingPr: LifecyclePrState
): boolean {
  if (!existingPr.hasBranchArtifact) {
    return true;
  }
  if (
    !(existingPr.currentPullRequestDetailId && existingPr.pullRequestDetailId)
  ) {
    return true;
  }
  return (
    existingPr.currentPullRequestDetailId === existingPr.pullRequestDetailId
  );
}

export function shouldApplyPullRequestLifecycleUpdate(
  current: LifecyclePrState | null,
  incoming: PullRequest,
  action: string
): LifecycleDecision {
  if (!current) {
    return { apply: true };
  }

  const incomingState = pullRequestState(incoming);
  if (
    action !== "edited" &&
    action !== "synchronize" &&
    current.prState === incomingState &&
    current.isDraft === (incoming.draft ?? false) &&
    current.headSha === incoming.head.sha
  ) {
    return { apply: false, reason: "duplicate" };
  }
  if (current.prState === GitHubPRState.Merged) {
    return { apply: false, reason: "merged_terminal" };
  }

  const terminalObservedAt = current.mergedAt ?? current.closedAt;
  const incomingUpdatedAt = new Date(incoming.updated_at);
  const opensLifecycle =
    action === "opened" ||
    action === "edited" ||
    action === "synchronize" ||
    action === "converted_to_draft" ||
    action === "ready_for_review" ||
    action === "reopened";
  if (
    terminalObservedAt &&
    opensLifecycle &&
    incomingUpdatedAt.getTime() <= terminalObservedAt.getTime()
  ) {
    return { apply: false, reason: "stale_open_event" };
  }

  if (
    current.prState === GitHubPRState.Closed &&
    action !== "reopened" &&
    opensLifecycle
  ) {
    return { apply: false, reason: "closed_terminal_for_action" };
  }

  return { apply: true };
}
