import type { ArtifactLinkMeasuredPullRequest } from "@repo/api/src/types/artifact";
import {
  type CloudBranchProjectionInput,
  type CloudPullRequestProjectionInput,
  observedPrStateForSelectedCloudPullRequest,
  projectCloudOwnedBranchAssociatedPullRequests,
} from "@/app/branches/branch-associated-pull-request-projection";

export function selectLinkedBranchPullRequest<
  Detail extends CloudPullRequestProjectionInput,
>(row: CloudBranchProjectionInput<Detail>) {
  const candidate = projectCloudOwnedBranchAssociatedPullRequests(row).selected;
  const pullRequest: ArtifactLinkMeasuredPullRequest | null = candidate
    ? {
        number: candidate.source.number,
        title: candidate.source.title,
        prState: observedPrStateForSelectedCloudPullRequest(candidate),
        htmlUrl: candidate.source.htmlUrl,
        repositoryFullName: candidate.repositoryFullName,
      }
    : null;
  return { selected: candidate?.source ?? null, pullRequest };
}
