import { GitHubPRState } from "./github-status.ts";

export function hasObservedPullRequestLifecycle(detail: {
  prState?: string | null;
  mergedAt?: Date | string | null;
  closedAt?: Date | string | null;
  githubCreatedAt?: Date | string | null;
}): boolean {
  return (
    detail.mergedAt != null ||
    detail.closedAt != null ||
    detail.prState === GitHubPRState.Merged ||
    detail.prState === GitHubPRState.Closed ||
    detail.githubCreatedAt != null
  );
}

export function hasObservedPullRequestEvidence(detail: {
  prState?: string | null;
  isDraft?: boolean | null;
  title?: string | null;
  reviewDecision?: string | null;
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
  mergedAt?: Date | string | null;
  closedAt?: Date | string | null;
  githubCreatedAt?: Date | string | null;
}): boolean {
  return (
    hasObservedPullRequestLifecycle(detail) ||
    detail.isDraft === true ||
    detail.title != null ||
    detail.reviewDecision != null ||
    detail.additions != null ||
    detail.deletions != null ||
    detail.changedFiles != null
  );
}
