import type { GetBranchesResponse } from "@repo/api/src/types/github";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { getRepositoryBranches } from "@repo/github";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { GitHubAccessIntent } from "@/lib/github/github-access";
import { getGitHubClient } from "@/lib/github/github-client-resolver";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";

const LOG_PREFIX = "[github/observed-repository-read]";

const VERIFIED_OBSERVED_REPOSITORY_SELECT = {
  id: true,
  repositoryFullName: true,
  owner: true,
  name: true,
  githubRepoId: true,
  isPrivate: true,
  lastPushedAt: true,
  defaultBranchName: true,
  defaultBranchAvailability: true,
  defaultBranchCompleteness: true,
  defaultBranchReason: true,
  defaultBranchSource: true,
  defaultBranchMechanism: true,
  defaultBranchTrigger: true,
  defaultBranchCredentialType: true,
  defaultBranchCredentialOwnerId: true,
  defaultBranchObservationKey: true,
  defaultBranchObservedAt: true,
  defaultBranchEventAt: true,
} as const;

type ObservedRepositoryRow = {
  id: string;
  repositoryFullName: string;
  owner: string | null;
  name: string | null;
  githubRepoId: string | null;
  isPrivate: boolean | null;
  lastPushedAt: Date | null;
  defaultBranchName: string | null;
  defaultBranchAvailability: string | null;
  defaultBranchCompleteness: string | null;
  defaultBranchReason: string | null;
  defaultBranchSource: string | null;
  defaultBranchMechanism: string | null;
  defaultBranchTrigger: string | null;
  defaultBranchCredentialType: string | null;
  defaultBranchCredentialOwnerId: string | null;
  defaultBranchObservationKey: string | null;
  defaultBranchObservedAt: Date | null;
  defaultBranchEventAt: Date | null;
};

export type VerifiedObservedRepository = Omit<
  ObservedRepositoryRow,
  "owner" | "name" | "githubRepoId" | "isPrivate"
> & {
  owner: string;
  name: string;
  githubRepoId: string;
  isPrivate: boolean;
  fullName: string;
};

export async function listVerifiedObservedRepositories(
  organizationId: string
): Promise<VerifiedObservedRepository[]> {
  const activeInstallation = await withDb((db) =>
    db.gitHubInstallation.findFirst({
      where: { organizationId, status: GitHubInstallationStatus.ACTIVE },
      select: { id: true },
    })
  );
  if (activeInstallation) {
    return [];
  }

  const rows = await withDb((db) =>
    db.gitHubObservedRepository.findMany({
      where: {
        organizationId,
        verificationState: GitHubObservedRepositoryVerificationState.Verified,
      },
      select: VERIFIED_OBSERVED_REPOSITORY_SELECT,
      orderBy: [
        { lastPushedAt: { sort: "desc", nulls: "last" } },
        { name: "asc" },
      ],
    })
  );
  return usableObservedRepositories(rows, organizationId);
}

export async function findVerifiedObservedRepository(
  observedRepositoryId: string,
  organizationId: string
): Promise<VerifiedObservedRepository | null> {
  const row = await withDb((db) =>
    db.gitHubObservedRepository.findFirst({
      where: {
        id: observedRepositoryId,
        organizationId,
        verificationState: GitHubObservedRepositoryVerificationState.Verified,
      },
      select: VERIFIED_OBSERVED_REPOSITORY_SELECT,
    })
  );
  if (!row) {
    return null;
  }
  return usableObservedRepositories([row], organizationId)[0] ?? null;
}

export type ObservedRepositoryReadInput = {
  repository: VerifiedObservedRepository;
  organizationId: string;
  userId: string;
};

export async function readObservedRepositoryBranches(
  input: ObservedRepositoryReadInput & { limit: number }
): Promise<GetBranchesResponse> {
  const octokit = await resolveObservedRepositoryOctokit(
    input,
    "Failed to fetch branches from GitHub"
  );
  try {
    const branches = await getRepositoryBranches(
      octokit,
      input.repository.owner,
      input.repository.name,
      input.limit
    );
    return { branches };
  } catch (error) {
    log.error(`${LOG_PREFIX} Failed to fetch branches`, {
      organizationId: input.organizationId,
      observedRepositoryId: input.repository.id,
      fullName: input.repository.fullName,
      error: parseError(error),
    });
    throw new Error("Failed to fetch branches from GitHub");
  }
}

async function resolveObservedRepositoryOctokit(
  input: ObservedRepositoryReadInput,
  failureMessage: string
) {
  const client = await getGitHubClient({
    organizationId: input.organizationId,
    userId: input.userId,
    target: { owner: input.repository.owner, repo: input.repository.name },
    intent: GitHubAccessIntent.ReadAsUser,
  });
  if (client.ok) {
    return client.value.octokit;
  }
  log.warn(`${LOG_PREFIX} Denied a verified observed repository read`, {
    organizationId: input.organizationId,
    observedRepositoryId: input.repository.id,
    fullName: input.repository.fullName,
    denialReason: client.error.reason,
  });
  throw new Error(failureMessage);
}

function usableObservedRepositories(
  rows: readonly ObservedRepositoryRow[],
  organizationId: string
): VerifiedObservedRepository[] {
  const usable: VerifiedObservedRepository[] = [];
  const corruptIds: string[] = [];
  for (const row of rows) {
    const { owner, name, githubRepoId, isPrivate } = row;
    if (!(owner && name && githubRepoId) || isPrivate === null) {
      corruptIds.push(row.id);
      continue;
    }
    usable.push({
      ...row,
      owner,
      name,
      githubRepoId,
      isPrivate,
      fullName: `${owner}/${name}`,
    });
  }
  if (corruptIds.length > 0) {
    log.error(
      `${LOG_PREFIX} Verified rows are missing the identity verification writes`,
      { organizationId, observedRepositoryIds: corruptIds }
    );
  }
  return usable;
}
