import type { GitHubPullRequestSummary } from "@repo/api/src/types/github";
import {
  type GitHubBundledPullRequestsStopReason,
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
  type GitHubReadModelPageInfo,
  type GitHubRepositoryDefaultObservationContext,
} from "@repo/api/src/types/github-read-model";
import {
  getRepositoryPullRequestsWithMetadata,
  type RepositoryPullRequestListResult,
} from "@repo/github";
import { v7 as uuidv7 } from "uuid";

type PullRequestListParameters = Parameters<
  typeof getRepositoryPullRequestsWithMetadata
>;

export type RepositoryPullRequestReadOptions = {
  limit?: number;
};

export function readRepositoryPullRequestsWithAuthority(
  octokit: PullRequestListParameters[0],
  owner: PullRequestListParameters[1],
  name: PullRequestListParameters[2],
  options: PullRequestListParameters[3],
  observer: PullRequestListParameters[4]
): Promise<RepositoryPullRequestListResult> {
  const repositoryDefaultContext: GitHubRepositoryDefaultObservationContext = {
    mechanism: GitHubFetchMechanism.Graphql,
    trigger: GitHubFetchTrigger.SurfaceOpen,
    credentialType: GitHubFetchCredentialType.GitHubApp,
    observationKey: `pull_request_graphql:${uuidv7()}`,
    observedAt: new Date().toISOString(),
  };
  return getRepositoryPullRequestsWithMetadata(
    octokit,
    owner,
    name,
    options,
    observer,
    repositoryDefaultContext
  );
}

export function buildRepositoryPullRequestsResponse(
  pullRequests: RepositoryPullRequestListResult
): GetPullRequestsResponse {
  return {
    pullRequests: pullRequests.pullRequests,
    hasMore: pullRequests.hasMore,
    truncated: pullRequests.truncated,
    pageInfo: pullRequests.pageInfo,
    stopReason: pullRequests.stopReason,
  };
}

export type GetPullRequestsResponse = {
  pullRequests: GitHubPullRequestSummary[];
  hasMore?: boolean;
  truncated?: boolean;
  pageInfo?: GitHubReadModelPageInfo;
  stopReason?: GitHubBundledPullRequestsStopReason;
};
