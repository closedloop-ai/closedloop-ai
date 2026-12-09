import "server-only";
import type { Octokit } from "@octokit/rest";
import {
  buildPullRequestsByNumberQuery,
  mapPullRequestsByNumberResponse,
  normalizePullRequestNumbers,
  type PullRequestsByNumberGraphqlResponse,
} from "@repo/api/src/github-pull-requests-by-number";
import { mapRateLimitBudget } from "@repo/api/src/github-read-model";
import type {
  GitHubBundledPullRequestsObserver,
  GitHubBundledPullRequestsResult,
  GitHubRepositoryDefaultObservationContext,
} from "@repo/api/src/types/github-read-model";
import { GitHubBundledPullRequestsStopReason } from "@repo/api/src/types/github-read-model";
import { log } from "@repo/observability/log";
import {
  classifyRepositoryAccessFailure,
  recoverPartialGraphqlEnvelope,
  toGitHubProviderFailure,
} from "./provider-error-classification";
import {
  type GitHubProviderResult,
  GitHubProviderResultStatus,
} from "./provider-result";

export async function queryPullRequestsByNumberWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  numbers: readonly number[],
  observer?: GitHubBundledPullRequestsObserver,
  repositoryDefaultContext?: GitHubRepositoryDefaultObservationContext
): Promise<GitHubProviderResult<GitHubBundledPullRequestsResult>> {
  const requested = normalizePullRequestNumbers(numbers);
  if (requested.length === 0) {
    return {
      status: GitHubProviderResultStatus.Success,
      value: emptyPullRequestsByNumberResult(),
    };
  }
  let data: PullRequestsByNumberGraphqlResponse;
  try {
    data = await octokit.graphql<PullRequestsByNumberGraphqlResponse>(
      buildPullRequestsByNumberQuery(requested),
      { owner, repo }
    );
  } catch (error) {
    const denial = classifyRepositoryAccessFailure(error, 0);
    if (denial) {
      return denial;
    }
    const failure = toGitHubProviderFailure(error);
    if (failure.status === GitHubProviderResultStatus.ProviderRateLimit) {
      return failure;
    }
    const partial = recoverPartialPullRequests(error);
    if (!partial) {
      return failure;
    }
    log.warn("[github/pull-requests-by-number] recovered from partial data", {
      owner,
      repo,
      requested: requested.length,
      graphqlErrorCount: partial.errors.length,
    });
    data = partial.data;
  }
  const mapped = mapPullRequestsByNumberResponse(
    data,
    undefined,
    repositoryDefaultContext
  );
  observer?.({
    page: 0,
    itemCount: mapped.pullRequests.length,
    rateLimit: mapped.rateLimit,
  });
  return { status: GitHubProviderResultStatus.Success, value: mapped };
}

function emptyPullRequestsByNumberResult(): GitHubBundledPullRequestsResult {
  return {
    pullRequests: [],
    rateLimit: mapRateLimitBudget(null),
    pageInfo: { hasNextPage: false, endCursor: null },
    hasMore: false,
    truncated: false,
    nextCursor: null,
    fetchedPages: 0,
    stopReason: GitHubBundledPullRequestsStopReason.Complete,
  };
}

function recoverPartialPullRequests(error: unknown) {
  return recoverPartialGraphqlEnvelope(error, isPullRequestsByNumberResponse);
}

function isPullRequestsByNumberResponse(
  value: unknown
): value is PullRequestsByNumberGraphqlResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { repository?: unknown }).repository === "object" &&
    (value as { repository?: unknown }).repository !== null
  );
}
