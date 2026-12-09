import { randomUUID } from "node:crypto";
import { BranchPushSource } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import type { GitHubPRState } from "@repo/api/src/types/github";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactType,
  GitHubInstallationStatus,
  type Prisma,
  withDb,
} from "@repo/database";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { linkValidSessionToBranch } from "@/__tests__/utils/db-helpers";

export const WINDOW_START = new Date("2026-07-01T00:00:00.000Z");
export const WINDOW_END = new Date("2026-07-31T23:59:59.999Z");
export const LAST_ACTIVITY_AT = new Date("2026-07-15T09:00:00.000Z");
export const IN_WINDOW_MERGED_AT = new Date("2026-07-15T12:00:00.000Z");
export const BEFORE_WINDOW_MERGED_AT = new Date("2026-06-01T12:00:00.000Z");
export const AFTER_WINDOW_MERGED_AT = new Date("2026-08-15T12:00:00.000Z");
export const VERIFIED_AT = new Date("2026-07-15T11:00:00.000Z");

export const REPO_FULL_NAME = "acme/delivery";
export const DEFAULT_BRANCH = "main";

export type SeedBranchInput = {
  organizationId: string;
  userId: string;
  repositoryId: string;
  githubRepoId: string;
  branchName: string;
  prNumber: number;
  pr?: SeedPrInput;
  historicalPr?: SeedPrInput & { prNumber: number };
  linkedPrNumbers?: readonly number[];
  linkMetadata?: Prisma.InputJsonObject;
  withoutPointer?: boolean;
  unlinked?: boolean;
};

export type SeedPrInput = {
  prState: GitHubPRState;
  mergedAt: Date | null;
  additions: number | null;
  deletions: number | null;
  repositoryFullName?: string;
  githubId?: string;
  unverified?: boolean;
  repoless?: boolean;
};

export async function seedBranch(input: SeedBranchInput): Promise<string> {
  const { organizationId, branchName } = input;
  const branchArtifactId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: `branch-${branchName}`,
        status: BranchStatus.Open,
        createdById: input.userId,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryId: input.repositoryId,
        repositoryFullName: REPO_FULL_NAME,
        branchName,
        firstPushedAt: LAST_ACTIVITY_AT,
        pushSource: BranchPushSource.Session,
        lastActivityAt: LAST_ACTIVITY_AT,
      },
      select: { artifactId: true },
    });
    if (input.historicalPr) {
      await db.pullRequestDetail.create({
        data: {
          organizationId,
          branchArtifactId: artifact.id,
          number: input.historicalPr.prNumber,
          repositoryId: input.repositoryId,
          prState: input.historicalPr.prState,
          mergedAt: input.historicalPr.mergedAt,
          additions: input.historicalPr.additions,
          deletions: input.historicalPr.deletions,
          isCurrent: false,
          lastVerifiedAt: VERIFIED_AT,
          headRefName: branchName,
          headRefOid: "b".repeat(40),
          ...prHeadRepositoryAuthority(input.githubRepoId),
        },
        select: { id: true },
      });
    }
    if (input.pr) {
      const pr = await db.pullRequestDetail.create({
        data: {
          organizationId,
          branchArtifactId: artifact.id,
          number: input.prNumber,
          repositoryId: input.pr.repoless ? null : input.repositoryId,
          repositoryFullName: input.pr.repositoryFullName ?? null,
          githubId: input.pr.githubId ?? null,
          prState: input.pr.prState,
          mergedAt: input.pr.mergedAt,
          additions: input.pr.additions,
          deletions: input.pr.deletions,
          isCurrent: !input.withoutPointer,
          lastVerifiedAt: input.pr.unverified ? null : VERIFIED_AT,
          headRefName: branchName,
          headRefOid: "a".repeat(40),
          ...prHeadRepositoryAuthority(input.githubRepoId),
        },
        select: { id: true },
      });
      if (!input.withoutPointer) {
        await db.branchDetail.update({
          where: { artifactId: artifact.id },
          data: { currentPullRequestDetailId: pr.id },
          select: { artifactId: true },
        });
      }
    }
    return artifact.id;
  });
  if (!input.unlinked) {
    await linkValidSessionToBranch({
      organizationId,
      userId: input.userId,
      branchArtifactId,
      label: branchName,
      sessionTimestamp: LAST_ACTIVITY_AT,
      linkKind: SessionArtifactLinkKind.SessionPr,
      metadata: input.linkMetadata ?? sessionPrLinkMetadata(input),
    });
  }
  await drainUntilQuiescent();
  return branchArtifactId;
}

export async function seedRepository(
  organizationId: string
): Promise<{ repositoryId: string; githubRepoId: string }> {
  const githubRepoId = `repo-${randomUUID().slice(0, 8)}`;
  const installation = await withDb((db) =>
    db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: randomUUID(),
        accountId: "acct-delivery",
        accountLogin: "acme",
        accountType: "Organization",
        status: GitHubInstallationStatus.ACTIVE,
        senderLogin: "sender",
        senderId: "sender-delivery",
        repositories: {
          create: {
            ...persistedGitHubRepositoryAuthority({
              githubRepoId,
              fullName: REPO_FULL_NAME,
              defaultBranch: DEFAULT_BRANCH,
            }),
            name: "delivery",
            owner: "acme",
            private: false,
          },
        },
      },
      include: { repositories: true },
    })
  );
  const repository = installation.repositories[0];
  if (!repository) {
    throw new Error("delivery invariant: failed to seed repository");
  }
  return { repositoryId: repository.id, githubRepoId };
}

function sessionPrLinkMetadata(input: SeedBranchInput): Prisma.InputJsonObject {
  const prNumbers = input.linkedPrNumbers ?? seededPrNumbers(input);
  if (prNumbers.length === 0) {
    return { linkKind: SessionArtifactLinkKind.SessionPr };
  }
  const linkKind =
    prNumbers.length > 1
      ? SessionArtifactLinkKind.SessionBranch
      : SessionArtifactLinkKind.SessionPr;
  return {
    linkKind,
    ...(prNumbers.length > 1
      ? {
          linkKinds: [
            SessionArtifactLinkKind.SessionBranch,
            SessionArtifactLinkKind.SessionPrSet,
          ],
        }
      : {}),
    prRefs: prNumbers.map((prNumber) => ({
      repositoryFullName: REPO_FULL_NAME,
      prNumber,
      relationTypes: [SessionPrRelationType.Created],
    })),
  };
}

function seededPrNumbers(input: SeedBranchInput): number[] {
  return [
    ...(input.historicalPr ? [input.historicalPr.prNumber] : []),
    ...(input.pr ? [input.prNumber] : []),
  ];
}

function prHeadRepositoryAuthority(githubRepoId: string) {
  const authority = persistedGitHubRepositoryAuthority({
    githubRepoId,
    fullName: REPO_FULL_NAME,
    defaultBranch: DEFAULT_BRANCH,
  });
  return {
    headRepositoryGithubId: authority.githubRepoId,
    headRepositoryFullName: authority.fullName,
    headRepositoryDefaultBranchName: authority.defaultBranchName,
    headRepositoryDefaultBranchAvailability:
      authority.defaultBranchAvailability,
    headRepositoryDefaultBranchCompleteness:
      authority.defaultBranchCompleteness,
    headRepositoryDefaultBranchReason: authority.defaultBranchReason,
    headRepositoryDefaultBranchSource: authority.defaultBranchSource,
    headRepositoryDefaultBranchMechanism: authority.defaultBranchMechanism,
    headRepositoryDefaultBranchTrigger: authority.defaultBranchTrigger,
    headRepositoryDefaultBranchCredentialType:
      authority.defaultBranchCredentialType,
    headRepositoryDefaultBranchCredentialOwnerId:
      authority.defaultBranchCredentialOwnerId,
    headRepositoryDefaultBranchObservationKey:
      authority.defaultBranchObservationKey,
    headRepositoryDefaultBranchObservedAt: authority.defaultBranchObservedAt,
    headRepositoryDefaultBranchEventAt: authority.defaultBranchEventAt,
  };
}
