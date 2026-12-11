import { BranchPushSource } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import {
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  RepositoryDefaultReason,
  RepositoryDefaultSource,
  repositoryDefaultAuthorityValidator,
} from "@repo/api/src/types/repository-default-identity";
import { VcsProviderKind } from "@repo/api/src/types/vcs-provider-kind";
import {
  type GitHubInstallationStatus,
  type Prisma,
  withDb,
} from "@repo/database";
import { v7 } from "uuid";
import {
  providerRepositoryId,
  repositoryFullName,
  seedOrganization,
} from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import type { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  type PullRequestHeadRepositoryObservation,
  persistPullRequestHeadRepositoryAuthority,
} from "@/app/branches/pull-request-head-authority";
import { createBranch } from "./session-link-facts.test-fixtures";

export const FORK_PROVIDER_REPOSITORY_ID = "1396402";
export const OTHER_PROVIDER_REPOSITORY_ID = "1396403";
export const DEFAULT_BRANCH = "main";
export const FIRST_OBSERVED_AT = "2026-11-01T09:00:00.000Z";
export const LATER_OBSERVED_AT = "2026-11-01T10:00:00.000Z";
export const HEAD_OID = "a".repeat(40);
export const VERIFIED_PUBLICATION_ENQUEUE_MIGRATION =
  "20261116120200_iss13964_stored_value_verified_publication_v1";

let pullRequestNumbers = 20_000;

export type PublicationWorld = {
  organizationId: string;
  installationId: string;
  repositoryId: string;
};

type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

export type PullRequestFacts = Pick<
  Prisma.PullRequestDetailUncheckedCreateInput,
  | "additions"
  | "changedFiles"
  | "closedAt"
  | "deletions"
  | "isDraft"
  | "lastVerifiedAt"
  | "mergedAt"
  | "prState"
  | "repositoryFullName"
  | "title"
>;

export async function seedPublicationWorld(
  organizations: OrganizationTracker
): Promise<PublicationWorld> {
  const { organizationId, repositoryId } = await seedOrganization(
    organizations,
    `iss13964-${v7()}`
  );
  const installation = await withDb((db) =>
    db.gitHubInstallation.findUniqueOrThrow({
      where: { organizationId },
      select: { id: true },
    })
  );
  return { organizationId, installationId: installation.id, repositoryId };
}

export function createPublicationBranch(
  world: PublicationWorld,
  options: { linked?: boolean; branchName?: string; fullName?: string } = {}
): Promise<{ id: string; branchName: string }> {
  return createBranch(world, {
    branchName: options.branchName,
    repositoryFullName: options.fullName ?? repositoryFullName,
    repositoryId: options.linked ? world.repositoryId : undefined,
  });
}

export async function createPullRequest(
  world: PublicationWorld,
  branchId: string,
  options: {
    id?: string;
    number?: number;
    repositoryId?: string | null;
    githubId?: string | null;
    facts?: PullRequestFacts;
  } = {}
): Promise<string> {
  pullRequestNumbers += 1;
  const number = options.number ?? pullRequestNumbers;
  const pullRequest = await withDb((db) =>
    db.pullRequestDetail.create({
      data: {
        id: options.id,
        organizationId: world.organizationId,
        branchArtifactId: branchId,
        repositoryId: options.repositoryId ?? null,
        repositoryFullName,
        githubId:
          options.githubId === undefined
            ? `iss13964-pr-${v7()}`
            : options.githubId,
        number,
        title: "ISS-13964",
        htmlUrl: `https://github.com/${repositoryFullName}/pull/${number}`,
        prState: GitHubPRState.Open,
        ...options.facts,
      },
      select: { id: true },
    })
  );
  return pullRequest.id;
}

export function availableHead(
  observationKey: string,
  observedAt: string,
  options: { providerRepositoryId?: string; defaultBranch?: string } = {}
): PullRequestHeadRepositoryObservation {
  return {
    authority: repositoryDefaultAuthorityValidator.parse({
      repository: {
        provider: VcsProviderKind.GitHub,
        providerRepositoryId:
          options.providerRepositoryId ?? providerRepositoryId,
        fullName: repositoryFullName,
      },
      evidence: {
        availability: RepositoryDefaultAvailability.Available,
        completeness: RepositoryDefaultCompleteness.Complete,
        defaultBranch: options.defaultBranch ?? DEFAULT_BRANCH,
      },
      provenance: provenance(observationKey, observedAt),
    }),
  };
}

export function unavailableHead(
  observationKey: string,
  observedAt: string
): PullRequestHeadRepositoryObservation {
  return {
    unavailable: {
      reason: RepositoryDefaultReason.ProviderError,
      provenance: provenance(observationKey, observedAt),
    },
  };
}

export function observeHead(
  world: PublicationWorld,
  pullRequestId: string,
  branchName: string,
  observation: PullRequestHeadRepositoryObservation
): Promise<boolean> {
  return withDb.tx((tx) =>
    persistPullRequestHeadRepositoryAuthority(
      tx,
      {
        organizationId: world.organizationId,
        pullRequestDetailId: pullRequestId,
      },
      observation,
      { name: branchName, oid: HEAD_OID }
    )
  );
}

export async function createPublishedBranch(
  world: PublicationWorld,
  options: { linked?: boolean; headProviderRepositoryId?: string } = {}
): Promise<{ id: string; branchName: string; pullRequestId: string }> {
  const branch = await createPublicationBranch(world, options);
  const pullRequestId = await createPullRequest(world, branch.id);
  await observeHead(
    world,
    pullRequestId,
    branch.branchName,
    availableHead(`grant-${v7()}`, FIRST_OBSERVED_AT, {
      providerRepositoryId: options.headProviderRepositoryId,
    })
  );
  return { ...branch, pullRequestId };
}

export async function stampFirstPush(
  branchId: string,
  pushSource: BranchPushSource | null = BranchPushSource.Session
): Promise<void> {
  await withDb((db) =>
    db.branchDetail.update({
      where: { artifactId: branchId },
      data: { firstPushedAt: new Date(FIRST_OBSERVED_AT), pushSource },
      select: { artifactId: true },
    })
  );
}

export async function setRepositoryRemovedAt(
  repositoryId: string,
  removedAt: Date | null
): Promise<void> {
  await withDb((db) =>
    db.gitHubInstallationRepository.update({
      where: { id: repositoryId },
      data: { removedAt },
      select: { id: true },
    })
  );
}

export async function setInstallationStatus(
  installationId: string,
  status: GitHubInstallationStatus
): Promise<void> {
  await withDb((db) =>
    db.gitHubInstallation.update({
      where: { id: installationId },
      data: { status },
      select: { id: true },
    })
  );
}

export async function createOtherRepository(
  world: PublicationWorld
): Promise<string> {
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.create({
      data: {
        installationId: world.installationId,
        githubRepoId: OTHER_PROVIDER_REPOSITORY_ID,
        fullName: repositoryFullName,
        name: "iss13964-other",
        owner: "iss13964",
        private: false,
      },
      select: { id: true },
    })
  );
  return repository.id;
}

export async function deleteRepository(repositoryId: string): Promise<void> {
  await withDb((db) =>
    db.gitHubInstallationRepository.delete({
      where: { id: repositoryId },
      select: { id: true },
    })
  );
}

export async function deleteInstallation(
  installationId: string
): Promise<void> {
  await withDb((db) =>
    db.gitHubInstallation.delete({
      where: { id: installationId },
      select: { id: true },
    })
  );
}

export async function moveInstallation(
  installationId: string,
  organizationId: string
): Promise<void> {
  await withDb((db) =>
    db.gitHubInstallation.update({
      where: { id: installationId },
      data: { organizationId },
      select: { id: true },
    })
  );
}

function provenance(observationKey: string, observedAt: string) {
  return {
    source: RepositoryDefaultSource.PullRequestGraphql,
    mechanism: GitHubFetchMechanism.Graphql,
    trigger: GitHubFetchTrigger.Backfill,
    credentialType: GitHubFetchCredentialType.GitHubApp,
    observationKey,
    observedAt,
  };
}
