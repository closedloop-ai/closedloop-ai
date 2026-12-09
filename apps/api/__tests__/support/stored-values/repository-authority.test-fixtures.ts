import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import {
  type RepositoryDefaultAuthority,
  RepositoryDefaultReason,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import { withDb } from "@repo/database";
import { v7 } from "uuid";
import {
  pointBranchAtPullRequest,
  providerRepositoryId,
  repositoryFullName,
} from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import type { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { persistIncompleteInstallationRepositoryObservation } from "@/app/integrations/github/service/incomplete-repository-observation";
import {
  bulkUpsertInstallationRepositories,
  type RepositoryInput,
} from "@/app/integrations/github/service/repository-sync";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";
import {
  mapGitHubRepositoryDefaultAuthority,
  repositoryDefaultAuthorityPersistenceData,
} from "@/lib/github/repository-default-authority";
import {
  createPullRequest,
  DEFAULT_BRANCH,
  type PublicationWorld,
  seedPublicationWorld,
} from "./verified-publication.test-fixtures";

export const REPOSITORY_AUTHORITY_ENQUEUE_MIGRATION =
  "20261116224200_iss13964_stored_value_repository_authority_v1";
export const AUTHORITY_OBSERVED_AT = "2026-11-01T08:00:00.000Z";

export const ELIGIBLE = [true] as const;
export const INELIGIBLE = [false] as const;
export const OTHER_DEFAULT_BRANCH = "trunk";
export const FORK_FULL_NAME = "iss13964-fork/cloud-eligibility";
export const PUBLIC_REPOSITORY = {
  providerRepositoryId: "1396410",
  fullName: "iss13964/public",
};
export const OBSERVED_REPOSITORY = {
  providerRepositoryId: "1396411",
  fullName: "iss13964/observed",
};

export type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

type RepositoryIdentity = { providerRepositoryId: string; fullName: string };

type ObservationOptions = {
  defaultBranch?: string;
  observedAt?: string;
};

export async function seedAuthorityWorld(
  organizations: OrganizationTracker
): Promise<PublicationWorld> {
  const world = await seedPublicationWorld(organizations);
  await observeRepository(world);
  return world;
}

export function availableDefault(
  repository: RepositoryIdentity,
  options: ObservationOptions = {}
): RepositoryDefaultAuthority {
  const authority = mapGitHubRepositoryDefaultAuthority({
    ...repository,
    defaultBranch: options.defaultBranch ?? DEFAULT_BRANCH,
    source: RepositoryDefaultSource.InstallationRepositoriesRest,
    mechanism: GitHubFetchMechanism.Rest,
    trigger: GitHubFetchTrigger.UserAction,
    credentialType: GitHubFetchCredentialType.GitHubApp,
    observationKey: `iss13964-${v7()}`,
    observedAt: new Date(options.observedAt ?? AUTHORITY_OBSERVED_AT),
  });
  if (!authority) {
    throw new Error("Expected a valid repository default authority");
  }
  return authority;
}

export async function observeRepository(
  world: PublicationWorld,
  options: Partial<RepositoryIdentity> & ObservationOptions = {}
): Promise<string> {
  const repository = {
    providerRepositoryId: options.providerRepositoryId ?? providerRepositoryId,
    fullName: options.fullName ?? repositoryFullName,
  };
  const [owner = "", name = ""] = repository.fullName.split("/");
  const input: RepositoryInput = {
    githubRepoId: repository.providerRepositoryId,
    fullName: repository.fullName,
    name,
    owner,
    private: false,
    defaultAuthority: availableDefault(repository, options),
  };
  await withDb.tx((tx) =>
    bulkUpsertInstallationRepositories(tx, world.installationId, [input])
  );
  const row = await withDb((db) =>
    db.gitHubInstallationRepository.findUniqueOrThrow({
      where: {
        installationId_githubRepoId: {
          installationId: world.installationId,
          githubRepoId: repository.providerRepositoryId,
        },
      },
      select: { id: true },
    })
  );
  return row.id;
}

export function walkIncompletely(
  world: PublicationWorld,
  observedAt: string
): Promise<void> {
  return persistIncompleteInstallationRepositoryObservation(
    world.installationId,
    [],
    {
      reason: RepositoryDefaultReason.ProviderError,
      provenance: {
        source: RepositoryDefaultSource.InstallationRepositoriesRest,
        mechanism: GitHubFetchMechanism.Rest,
        trigger: GitHubFetchTrigger.UserAction,
        credentialType: GitHubFetchCredentialType.GitHubApp,
        observationKey: `iss13964-walk-${v7()}`,
        observedAt,
      },
    }
  );
}

export async function createPublicRepository(
  world: PublicationWorld,
  repository: RepositoryIdentity,
  options: ObservationOptions = {}
): Promise<string> {
  const [owner = "", name = ""] = repository.fullName.split("/");
  const row = await withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId: world.organizationId,
        githubRepoId: repository.providerRepositoryId,
        fullName: repository.fullName,
        owner,
        name,
        htmlUrl: `https://github.com/${repository.fullName}`,
        ...repositoryDefaultAuthorityPersistenceData(
          availableDefault(repository, options)
        ),
      },
      select: { id: true },
    })
  );
  return row.id;
}

export async function createObservedRepository(
  world: PublicationWorld,
  fullName: string
): Promise<string> {
  const row = await withDb((db) =>
    db.gitHubObservedRepository.create({
      data: {
        organizationId: world.organizationId,
        repositoryFullName: fullName,
        verificationState: GitHubObservedRepositoryVerificationState.Pending,
      },
      select: { id: true },
    })
  );
  return row.id;
}

export async function settleObservedRepositoryVerified(
  observedRepositoryId: string,
  repository: RepositoryIdentity,
  options: ObservationOptions = {}
): Promise<void> {
  await withDb((db) =>
    db.gitHubObservedRepository.update({
      where: { id: observedRepositoryId },
      data: {
        verificationState: GitHubObservedRepositoryVerificationState.Verified,
        githubRepoId: repository.providerRepositoryId,
        ...repositoryDefaultAuthorityPersistenceData(
          availableDefault(repository, options)
        ),
      },
      select: { id: true },
    })
  );
}

export async function setPullRequestHeadIdentity(
  pullRequestId: string,
  head: { fullName?: string; providerRepositoryId?: string }
): Promise<void> {
  await withDb((db) =>
    db.pullRequestDetail.update({
      where: { id: pullRequestId },
      data: {
        headRepositoryFullName: head.fullName,
        headRepositoryGithubId: head.providerRepositoryId,
      },
      select: { id: true },
    })
  );
}

export async function createPointedPullRequest(
  world: PublicationWorld,
  branchId: string,
  head: { fullName?: string; providerRepositoryId?: string }
): Promise<string> {
  const pullRequestId = await createPullRequest(world, branchId);
  await setPullRequestHeadIdentity(pullRequestId, head);
  await pointBranchAtPullRequest(branchId, pullRequestId);
  return pullRequestId;
}
