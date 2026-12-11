import type { GetBranchesResponse } from "@repo/api/src/types/github";
import { GitHubInstallationStatus as ApiGitHubInstallationStatusValue } from "@repo/api/src/types/github";
import type { GitHubInstallationRepository } from "@repo/database";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { getRepositoryBranches } from "@repo/github";
import { getInstallationOctokit } from "@repo/github/installation-auth";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  createGitHubReadCostObserver,
  type GitHubReadCostRoute,
} from "@/lib/github/github-read-cost-log";
import { publicRepositoryService } from "../public-repositories/service";
import {
  findVerifiedObservedRepository,
  listVerifiedObservedRepositories,
  readObservedRepositoryBranches,
  type VerifiedObservedRepository,
} from "./observed-repository-read";
import {
  buildRepositoryPullRequestsResponse,
  type GetPullRequestsResponse,
  type RepositoryPullRequestReadOptions,
  readRepositoryPullRequestsWithAuthority,
} from "./pull-request-list-read";
import { requireRepositoryIdentity } from "./repository-identity";

/**
 * Get repositories for an organization's GitHub installation.
 * Returns active repositories associated with the installation.
 * Tombstoned rows (PLN-634) are filtered out so they no longer appear in
 * pickers or pool queries, while remaining FK-resolvable for branch/PR
 * history.
 *
 * @param organizationId - Organization ID to scope the query
 * @param orderBy - Optional sort order (default: lastPushedAt desc with nulls last, then name asc)
 */
export async function readInstallationRepositories(
  organizationId: string,
  orderBy?: Array<{
    lastPushedAt?: { sort: "asc" | "desc"; nulls?: "first" | "last" };
    name?: "asc" | "desc";
  }>
): Promise<GitHubInstallationRepository[]> {
  const installation = await withDb((db) =>
    db.gitHubInstallation.findFirst({
      where: {
        organizationId,
        status: ApiGitHubInstallationStatusValue.Active,
      },
      include: {
        repositories: {
          where: { removedAt: null },
          orderBy: orderBy ?? [
            { lastPushedAt: { sort: "desc", nulls: "last" } },
            { name: "asc" },
          ],
        },
      },
    })
  );

  if (!installation) {
    return [];
  }

  return installation.repositories;
}

export function readObservedRepositories(
  organizationId: string
): Promise<VerifiedObservedRepository[]> {
  return listVerifiedObservedRepositories(organizationId);
}

/**
 * Get branches for a GitHub repository.
 * Fetches installation-backed repos via GitHub GraphQL, then verified
 * observation rows read as the requesting user, and finally falls back to the
 * public-repository store for repos added without an installation.
 *
 * @param repositoryId - Internal UUID of GitHubInstallationRepository
 * @param organizationId - Organization ID for authorization
 * @param limit - Maximum number of branches to return (default: 20)
 * @param readerUserId - Whose credential the installation-free path reads
 *   with. Absent for server-side callers, which only ever hold installation
 *   repository ids; the observation path is skipped without it rather than
 *   silently borrowing someone else's grant.
 */
export async function readBranches(
  repositoryId: string,
  organizationId: string,
  limit = 20,
  readerUserId?: string
): Promise<GetBranchesResponse> {
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        id: repositoryId,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      include: {
        installation: true,
      },
    })
  );

  if (!repository) {
    const observed = await resolveObservedRepository(
      repositoryId,
      organizationId,
      readerUserId
    );
    if (observed) {
      return readObservedRepositoryBranches({
        repository: observed.repository,
        organizationId,
        userId: observed.userId,
        limit,
      });
    }
    return publicRepositoryService.getBranches(
      repositoryId,
      organizationId,
      limit
    );
  }

  const { owner, repo: name } = requireRepositoryIdentity(repository.fullName);

  try {
    const branches = await getRepositoryBranches(
      await getInstallationOctokit(repository.installation.installationId),
      owner,
      name,
      limit
    );

    return { branches };
  } catch (error) {
    log.error("[github/service] Failed to fetch branches", {
      repositoryId,
      fullName: repository.fullName,
      error: parseError(error),
    });
    throw new Error("Failed to fetch branches from GitHub");
  }
}

export async function readPullRequests(
  repositoryId: string,
  organizationId: string,
  options?: RepositoryPullRequestReadOptions,
  costRoute?: GitHubReadCostRoute
): Promise<GetPullRequestsResponse> {
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        id: repositoryId,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      include: { installation: true },
    })
  );

  if (!repository) {
    throw new Error("Repository not found");
  }

  const { owner, repo: name } = requireRepositoryIdentity(repository.fullName);

  try {
    const pullRequests = await readRepositoryPullRequestsWithAuthority(
      await getInstallationOctokit(repository.installation.installationId),
      owner,
      name,
      { state: "all", limit: options?.limit ?? 30 },
      costRoute
        ? createGitHubReadCostObserver({
            route: costRoute,
            organizationId,
            repositoryId: repository.id,
            repositoryFullName: repository.fullName,
          })
        : undefined
    );

    return buildRepositoryPullRequestsResponse(pullRequests);
  } catch (error) {
    log.error("[github/service] Failed to fetch pull requests", {
      repositoryId,
      organizationId,
      error: parseError(error),
    });
    throw new Error("Failed to fetch pull requests from GitHub");
  }
}

async function resolveObservedRepository(
  repositoryId: string,
  organizationId: string,
  readerUserId: string | undefined
): Promise<{ repository: VerifiedObservedRepository; userId: string } | null> {
  if (!readerUserId) {
    return null;
  }
  const repository = await findVerifiedObservedRepository(
    repositoryId,
    organizationId
  );
  return repository ? { repository, userId: readerUserId } : null;
}
