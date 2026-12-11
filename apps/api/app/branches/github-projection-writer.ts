import {
  BranchBaseBranchSource,
  BranchHeadShaSource,
} from "@repo/api/src/types/artifact";
import type { GitHubActorType } from "@repo/api/src/types/github-actor";
import type { Prisma, TransactionClient } from "@repo/database";
import { invalidateBranchStatusChecksForHeadChange } from "@/lib/branch-status-checks";
import {
  type GitHubFetchProvenance,
  gitHubFetchProvenanceData,
} from "@/lib/github-fetch-provenance";
import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";
import { emitBranchDetailChanged } from "./branch-detail-signal";
import { ensurePullRequestAuthorIdentity } from "./pull-request-author-identity";
import {
  lockPullRequestActivityIdentityInTransaction,
  relinkPullRequestBranchInTransaction,
} from "./pull-request-branch-relink";
import {
  type PullRequestHeadRepositoryObservation,
  persistPullRequestHeadRepositoryAuthority,
} from "./pull-request-head-authority";
import { pullRequestLocData } from "./pull-request-loc-data";
import { reconcilePullRequestProviderIdentityInTransaction } from "./pull-request-provider-identity";
import { acquirePullRequestProviderIdentityLockInTransaction } from "./pull-request-provider-lock";

export type BranchPullRequestProjectionInput = {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  githubId: string;
  number: number;
  title: string;
  body?: string | null;
  htmlUrl: string;
  headBranch: string;
  baseBranch: string;
  headSha?: string | null;
  prState: Prisma.PullRequestDetailUncheckedCreateWithoutBranchArtifactInput["prState"];
  isDraft: boolean;
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
  checksStatus?: Prisma.BranchDetailUpdateInput["checksStatus"];
  reviewDecision?: Prisma.PullRequestDetailUncheckedCreateWithoutBranchArtifactInput["reviewDecision"];
  githubCreatedAt?: Date | null;
  githubUpdatedAt?: Date | null;
  closedAt?: Date | null;
  mergedAt?: Date | null;
  mergeCommitSha?: string | null;
  headRefOid?: string | null;
  authorLogin?: string | null;
  authorProviderUserId?: string | null;
  authorActorType?: GitHubActorType | null;
  verifiedAt?: Date;
  headRepositoryObservation?: PullRequestHeadRepositoryObservation;
  fetchProvenance?: GitHubFetchProvenance;
};

export type ExistingBranchPullRequestProjectionTarget = {
  branchArtifactId: string;
  pullRequestDetailId?: string | null;
  pullRequestBranchArtifactId?: string | null;
  currentHeadSha?: string | null;
  branchProjectionMode?: BranchProjectionMode;
};

export const BranchProjectionMode = {
  Full: "full",
  PointerOnly: "pointer_only",
} as const;
export type BranchProjectionMode =
  (typeof BranchProjectionMode)[keyof typeof BranchProjectionMode];

export function buildPullRequestDetailCreate(
  input: BranchPullRequestProjectionInput
): Prisma.PullRequestDetailUncheckedCreateWithoutBranchArtifactInput {
  const create: Prisma.PullRequestDetailUncheckedCreateWithoutBranchArtifactInput =
    {
      organizationId: input.organizationId,
      repositoryId: input.repositoryId,
      githubId: input.githubId,
      number: input.number,
      title: input.title,
      htmlUrl: input.htmlUrl,
      body: input.body ?? null,
      prState: input.prState,
      isDraft: input.isDraft,
      ...pullRequestLocData(input),
      isCurrent: true,
      githubCreatedAt: input.githubCreatedAt ?? null,
      githubUpdatedAt: input.githubUpdatedAt ?? null,
      closedAt: input.closedAt ?? null,
      mergedAt: input.mergedAt ?? null,
      mergeCommitSha: input.mergeCommitSha ?? null,
      authorLogin: input.authorLogin ?? null,
      authorProviderUserId: input.authorProviderUserId ?? null,
      authorActorType: input.authorActorType ?? null,
      baseRefName: input.baseBranch || null,
      lastVerifiedAt: input.verifiedAt ?? null,
      lastRefreshAttemptAt: input.verifiedAt ?? null,
      ...gitHubFetchProvenanceData(input.fetchProvenance),
    };
  if (input.reviewDecision !== undefined) {
    create.reviewDecision = input.reviewDecision;
  }
  return create;
}

export type PullRequestDetailFieldsInput = Omit<
  BranchPullRequestProjectionInput,
  | "checksStatus"
  | "githubId"
  | "headRefOid"
  | "headRepositoryObservation"
  | "headSha"
  | "headBranch"
  | "organizationId"
  | "repositoryFullName"
  | "repositoryId"
>;

export function buildPullRequestDetailUpdate(
  input: PullRequestDetailFieldsInput,
  options?: { setCurrent?: boolean }
): Prisma.PullRequestDetailUncheckedUpdateInput {
  const update: Prisma.PullRequestDetailUncheckedUpdateInput = {
    title: input.title,
    htmlUrl: input.htmlUrl,
    body: input.body ?? undefined,
    prState: input.prState,
    isDraft: input.isDraft,
    ...pullRequestLocData(input),
    ...(options?.setCurrent === false ? {} : { isCurrent: true }),
    ...gitHubFetchProvenanceData(input.fetchProvenance),
  };
  if (input.reviewDecision !== undefined) {
    update.reviewDecision = input.reviewDecision;
  }
  if (input.githubCreatedAt !== undefined) {
    update.githubCreatedAt = input.githubCreatedAt;
  }
  if (input.githubUpdatedAt !== undefined) {
    update.githubUpdatedAt = input.githubUpdatedAt;
  }
  if (input.closedAt !== undefined) {
    update.closedAt = input.closedAt;
  }
  if (input.mergedAt !== undefined) {
    update.mergedAt = input.mergedAt;
  }
  if (input.mergeCommitSha !== undefined) {
    update.mergeCommitSha = input.mergeCommitSha;
  }
  if (input.authorLogin !== undefined) {
    update.authorLogin = input.authorLogin;
  }
  if (input.authorProviderUserId !== undefined) {
    update.authorProviderUserId = input.authorProviderUserId;
  }
  if (input.authorActorType !== undefined) {
    update.authorActorType = input.authorActorType;
  }
  if (input.baseBranch) {
    update.baseRefName = input.baseBranch;
  }
  if (input.verifiedAt !== undefined) {
    update.lastVerifiedAt = input.verifiedAt;
    update.lastRefreshAttemptAt = input.verifiedAt;
  }
  return update;
}

export async function writeExistingBranchPullRequestProjection(
  db: TransactionClient,
  target: ExistingBranchPullRequestProjectionTarget,
  input: BranchPullRequestProjectionInput
): Promise<{ id: string }> {
  const prepared = await preparePullRequestBranchAssociation(db, target, input);
  if (prepared.stale) {
    if (!prepared.pullRequestDetailId) {
      throw new Error("stale pull request projection has no owner");
    }
    return { id: prepared.pullRequestDetailId };
  }
  if (target.branchProjectionMode !== BranchProjectionMode.PointerOnly) {
    const updatedBranch = await db.branchDetail.updateMany({
      where: {
        artifactId: target.branchArtifactId,
        organizationId: input.organizationId,
      },
      data: {
        branchName: input.headBranch,
        baseBranch: input.baseBranch,
        baseBranchSource: BranchBaseBranchSource.PullRequestBase,
        headSha: input.headSha ?? null,
        headShaSource: input.headSha
          ? BranchHeadShaSource.PullRequestWebhook
          : null,
        ...(input.checksStatus === undefined
          ? {}
          : { checksStatus: input.checksStatus }),
        ...gitHubFetchProvenanceData(input.fetchProvenance),
      },
    });
    if (updatedBranch.count !== 1) {
      throw new Error("pull request projection target Branch changed");
    }
    if (prepared.currentHeadSha !== (input.headSha ?? null)) {
      await invalidateBranchStatusChecksForHeadChange(
        db,
        target.branchArtifactId
      );
    }
  }

  const prDetail = prepared.pullRequestDetailId
    ? await updatePullRequestDetail(db, prepared.pullRequestDetailId, input)
    : await upsertPullRequestDetailForBranch(
        db,
        target.branchArtifactId,
        input
      );

  await ensurePullRequestAuthorIdentity(db, {
    organizationId: input.organizationId,
    githubId: input.githubId,
    authorProviderUserId: input.authorProviderUserId,
    authorLogin: input.authorLogin,
    authorActorType: input.authorActorType,
  });

  await persistPullRequestHeadRepositoryAuthority(
    db,
    {
      organizationId: input.organizationId,
      pullRequestDetailId: prDetail.id,
    },
    input.headRepositoryObservation,
    {
      name: input.headBranch,
      oid: input.headRefOid === undefined ? input.headSha : input.headRefOid,
    }
  );

  const owned = await db.pullRequestDetail.findFirst({
    where: {
      id: prDetail.id,
      organizationId: input.organizationId,
      branchArtifactId: target.branchArtifactId,
    },
    select: { id: true },
  });
  if (!owned) {
    throw new Error("pull request projection Branch ownership changed");
  }
  await db.pullRequestDetail.updateMany({
    where: {
      organizationId: input.organizationId,
      branchArtifactId: target.branchArtifactId,
      isCurrent: true,
      id: { not: prDetail.id },
    },
    data: { isCurrent: false },
  });

  const pointed = await db.branchDetail.updateMany({
    where: {
      artifactId: target.branchArtifactId,
      organizationId: input.organizationId,
    },
    data: { currentPullRequestDetailId: prDetail.id },
  });
  if (pointed.count !== 1) {
    throw new Error("pull request projection current pointer changed");
  }

  await emitBranchDetailChanged(
    db,
    input.organizationId,
    target.branchArtifactId
  );
  if (prepared.previousBranchArtifactId) {
    await emitBranchDetailChanged(
      db,
      input.organizationId,
      prepared.previousBranchArtifactId
    );
  }
  return { id: prDetail.id };
}

async function preparePullRequestBranchAssociation(
  db: TransactionClient,
  target: ExistingBranchPullRequestProjectionTarget,
  input: BranchPullRequestProjectionInput
): Promise<PreparedPullRequestAssociation> {
  const targetBranch = await db.branchDetail.findFirst({
    where: {
      artifactId: target.branchArtifactId,
      organizationId: input.organizationId,
    },
    select: { artifactId: true, headSha: true },
  });
  if (!targetBranch) {
    throw new Error("pull request projection target Branch was not found");
  }
  const pullRequestDetailId = input.repositoryId
    ? await reconcilePullRequestProviderIdentityInTransaction(db, {
        organizationId: input.organizationId,
        repositoryId: input.repositoryId,
        repositoryFullName: input.repositoryFullName,
        githubId: input.githubId,
        number: input.number,
      })
    : await resolveRepoLessProjectionRow(db, input);
  if (!pullRequestDetailId) {
    return {
      pullRequestDetailId: null,
      currentHeadSha: targetBranch.headSha,
      stale: false,
    };
  }
  await lockPullRequestActivityIdentityInTransaction(
    db,
    input.organizationId,
    pullRequestDetailId
  );
  const current = await db.pullRequestDetail.findFirst({
    where: { id: pullRequestDetailId, organizationId: input.organizationId },
    select: {
      id: true,
      branchArtifactId: true,
      githubUpdatedAt: true,
      headRefName: true,
    },
  });
  if (!current) {
    throw new Error("pull request projection identity disappeared");
  }
  const stale = isStaleProjection(current, input);
  if (!stale && current.branchArtifactId !== target.branchArtifactId) {
    await relinkPullRequestBranchInTransaction(db, {
      organizationId: input.organizationId,
      pullRequestDetailId,
      branchArtifactId: target.branchArtifactId,
      repositoryFullName: input.repositoryFullName,
      pullRequestNumber: input.number,
    });
  }
  return {
    pullRequestDetailId,
    currentHeadSha: targetBranch.headSha,
    stale,
    ...(current.branchArtifactId &&
    current.branchArtifactId !== target.branchArtifactId
      ? { previousBranchArtifactId: current.branchArtifactId }
      : {}),
  };
}

async function updatePullRequestDetail(
  db: TransactionClient,
  pullRequestDetailId: string,
  input: BranchPullRequestProjectionInput
): Promise<{ id: string }> {
  const updated = await db.pullRequestDetail.updateMany({
    where: {
      id: pullRequestDetailId,
      organizationId: input.organizationId,
    },
    data: buildPullRequestDetailUpdate(input),
  });
  if (updated.count !== 1) {
    throw new Error("pull request projection row changed");
  }
  return { id: pullRequestDetailId };
}

function upsertPullRequestDetailForBranch(
  db: TransactionClient,
  branchArtifactId: string,
  input: BranchPullRequestProjectionInput
): Promise<{ id: string }> {
  const { repositoryId } = input;
  if (repositoryId === null) {
    throw new Error(
      "upsertPullRequestDetailForBranch requires a repositoryId; a repo-less row must update by pullRequestDetailId"
    );
  }
  const verifiedAt = input.verifiedAt ?? new Date();
  return db.pullRequestDetail.upsert({
    where: {
      repositoryId_number: {
        repositoryId,
        number: input.number,
      },
    },
    create: {
      branchArtifactId,
      ...buildPullRequestDetailCreate(input),
      lastVerifiedAt: verifiedAt,
      lastRefreshAttemptAt: verifiedAt,
    },
    update: {
      ...buildPullRequestDetailUpdate(input),
      isCurrent: true,
      lastVerifiedAt: verifiedAt,
      lastRefreshAttemptAt: verifiedAt,
    },
    select: { id: true },
  });
}

async function resolveRepoLessProjectionRow(
  db: TransactionClient,
  input: BranchPullRequestProjectionInput
): Promise<string | null> {
  await acquirePullRequestProviderIdentityLockInTransaction(db, {
    organizationId: input.organizationId,
    repositoryFullName: input.repositoryFullName,
    number: input.number,
  });
  const row = await db.pullRequestDetail.findFirst({
    where: repoLessProjectionRowWhere(input),
    orderBy: { id: "asc" },
    select: { id: true },
  });
  return row?.id ?? null;
}

export function repoLessProjectionRowWhere(input: {
  organizationId: string;
  repositoryFullName: string;
  number: number;
  githubId: string;
}) {
  return {
    organizationId: input.organizationId,
    repositoryId: null,
    repositoryFullName: input.repositoryFullName,
    number: input.number,
    OR: [{ githubId: input.githubId }, { githubId: null }],
  };
}

function isStaleProjection(
  current: {
    githubUpdatedAt: Date | null;
    headRefName: string | null;
  },
  input: BranchPullRequestProjectionInput
): boolean {
  const incoming = input.githubUpdatedAt;
  if (incoming === undefined || incoming === null) {
    return false;
  }
  if (!isWithinTrustedFutureBoundary(incoming, new Date())) {
    throw new Error("pull request projection timestamp is not trustworthy");
  }
  if (!current.githubUpdatedAt) {
    return false;
  }
  if (incoming.getTime() < current.githubUpdatedAt.getTime()) {
    return true;
  }
  return (
    incoming.getTime() === current.githubUpdatedAt.getTime() &&
    current.headRefName !== null &&
    current.headRefName !== input.headBranch
  );
}

type PreparedPullRequestAssociation = {
  previousBranchArtifactId?: string;
  pullRequestDetailId: string | null;
  currentHeadSha: string | null;
  stale: boolean;
};
