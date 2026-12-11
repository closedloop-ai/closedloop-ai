import type { GitHubPRState } from "@repo/api/src/types/github";

export type DesktopPullRequestDetailData = {
  prState?: GitHubPRState;
  isDraft?: boolean;
  title?: string;
  htmlUrl?: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  mergedAt?: Date;
  closedAt?: Date;
  baseRefName?: string;
};

const DESKTOP_PR_DETAIL_OBSERVED_FACT: Record<
  keyof DesktopPullRequestDetailData,
  boolean
> = {
  prState: true,
  isDraft: true,
  title: true,
  htmlUrl: false,
  additions: true,
  deletions: true,
  changedFiles: true,
  mergedAt: true,
  closedAt: true,
  baseRefName: true,
};

const DESKTOP_PR_DETAIL_FETCHABLE_COLUMN: Record<
  keyof DesktopPullRequestDetailData,
  string | null
> = {
  title: "title",
  additions: "additions",
  deletions: "deletions",
  changedFiles: "changed_files",
  mergedAt: "merged_at",
  closedAt: "closed_at",
  prState: null,
  isDraft: null,
  htmlUrl: null,
  baseRefName: null,
};

export const DESKTOP_PR_FETCHABLE_FACT_COLUMNS: readonly string[] =
  Object.values(DESKTOP_PR_DETAIL_FETCHABLE_COLUMN).filter(
    (column): column is string => column !== null
  );

export function hasObservedPullRequestFacts(
  facts: DesktopPullRequestDetailData
): boolean {
  return Object.keys(facts).some(
    (key) =>
      DESKTOP_PR_DETAIL_OBSERVED_FACT[key as keyof DesktopPullRequestDetailData]
  );
}

export function hasFetchablePullRequestFacts(
  facts: DesktopPullRequestDetailData
): boolean {
  return Object.keys(facts).some(
    (key) =>
      DESKTOP_PR_DETAIL_FETCHABLE_COLUMN[
        key as keyof DesktopPullRequestDetailData
      ] !== null
  );
}

export function desktopFreshnessStamps(
  facts: DesktopPullRequestDetailData,
  observedAt: Date
): { lastVerifiedAt?: Date; lastRefreshAttemptAt?: Date } {
  return {
    ...(hasObservedPullRequestFacts(facts)
      ? { lastVerifiedAt: observedAt }
      : {}),
    ...(hasFetchablePullRequestFacts(facts)
      ? { lastRefreshAttemptAt: observedAt }
      : {}),
  };
}
