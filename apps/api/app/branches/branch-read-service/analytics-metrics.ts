import type { BranchAnalyticsMetrics } from "../branch-analytics-kpis";
import type { BranchAnalyticsArtifactRow } from "../branch-analytics-select";
import {
  observedPrStateForSelectedCloudPullRequest,
  projectCloudOwnedBranchAssociatedPullRequests,
  statusForSelectedCloudPullRequest,
} from "../branch-associated-pull-request-projection";
import { analyticsPullRequestSize, currentFileTotals } from "../branch-loc";

export function toBranchAnalyticsMetrics(
  row: BranchAnalyticsArtifactRow
): BranchAnalyticsMetrics {
  const associatedPullRequests =
    projectCloudOwnedBranchAssociatedPullRequests(row);
  const selected = associatedPullRequests.selected ?? null;
  const pr = selected?.source ?? null;
  const status = statusForSelectedCloudPullRequest(row.status, selected);
  const fileTotals = currentFileTotals(
    row.branch.fileChangeTotals,
    row.branch.fileCacheHeadSha,
    row.branch.headSha,
    row.branch.fileCacheCapped
  );
  return {
    id: row.id,
    status,
    multiPrWarning: associatedPullRequests.collection.items.length > 1,
    prState: observedPrStateForSelectedCloudPullRequest(selected),
    mergedAt: pr?.mergedAt ?? null,
    additions: fileTotals.additions,
    deletions: fileTotals.deletions,
    prSize: analyticsPullRequestSize(status, fileTotals),
  };
}
