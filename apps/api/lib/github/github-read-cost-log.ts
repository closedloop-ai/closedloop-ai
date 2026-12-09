import type { GitHubBundledPullRequestsObserver } from "@repo/api/src/types/github-read-model";
import { log } from "@repo/observability/log";

export const GITHUB_READ_COST_EVENT = "[github-read-cost]";

export const GitHubReadCostRoute = {
  Backfill: "backfill",
} as const;
export type GitHubReadCostRoute =
  (typeof GitHubReadCostRoute)[keyof typeof GitHubReadCostRoute];

export type GitHubReadCostContext = {
  route: GitHubReadCostRoute;
  organizationId: string;
  repositoryId?: string | null;
  repositoryFullName: string;
};

export function createGitHubReadCostObserver(
  context: GitHubReadCostContext
): GitHubBundledPullRequestsObserver {
  return (observation) => {
    log.info(GITHUB_READ_COST_EVENT, {
      route: context.route,
      organizationId: context.organizationId,
      repositoryId: context.repositoryId ?? null,
      repositoryFullName: context.repositoryFullName,
      page: observation.page,
      itemCount: observation.itemCount,
      cost: observation.rateLimit.cost,
      remaining: observation.rateLimit.remaining,
      resetAt: observation.rateLimit.resetAt,
      budgetState: observation.rateLimit.state,
    });
  };
}
