import { randomUUID } from "node:crypto";
import {
  type ArtifactLinkOrigin,
  BranchBaseBranchSource,
  BranchFileCacheStatus,
  type BranchHeadShaSource,
  type BranchPushSource,
  BranchSyncStatus,
} from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { GitHubPRState as GitHubPRStateValue } from "@repo/api/src/types/github";
import type { GitHubActorType } from "@repo/api/src/types/github-actor";
import type { PullRequestArtifactLinkResult } from "@repo/api/src/types/pull-request-artifact-link";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import {
  type Artifact,
  ArtifactSubtype,
  ArtifactType,
  type BranchDetail,
  ChecksStatus,
  type Prisma,
  type PullRequestDetail,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { indexBranchArtifactAfterCommit } from "@/app/branches/branch-search-index";
import { writeBranchSourceLink } from "@/app/branches/branch-source-link";
import { parseStoredSnapshot } from "@/app/documents/repository-snapshot-helpers";
import { invalidateBranchStatusChecksForHeadChange } from "@/lib/branch-status-checks";
import { getPrismaErrorCode } from "@/lib/db-utils";
import {
  type GitHubFetchProvenance,
  gitHubFetchProvenanceData,
} from "@/lib/github-fetch-provenance";
import { dispatchInferredOwnershipNotifications } from "@/lib/ownership-notifications";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { deleteBranchArtifact } from "./branch-delete";
import type {
  BranchOwnerAssignment,
  CollectBranchOwnerAssignments,
} from "./branch-owner-seed/branch-owner-seed";
import { seedBranchOwners } from "./branch-owner-seed/branch-owner-seed";
import { stampBranchFirstPush } from "./branch-push-state";
import {
  applyDeleteTransition,
  applyHeadTransition,
  decideBranchStatus,
  type HeadTransitionResult,
  parseBranchBaseBranchSource,
  parseBranchHeadShaSource,
  resolveBaseProvenance,
  resolveDeletedAtUpdate,
  resolveUpdateBranchStatus,
  scheduleFileChangeCacheRefresh,
} from "./branch-state-transitions";
import {
  addsBranchSourceLink,
  type BranchUpsertField,
  branchUpsertChangedFields,
} from "./branch-upsert-changed-fields";
import { resolveCloudBranchWriteEligibility } from "./branch-write-eligibility";
import { ensurePullRequestAuthorIdentity } from "./pull-request-author-identity";
import { relinkPullRequestBranchInTransaction } from "./pull-request-branch-relink";
import {
  type PullRequestHeadRepositoryObservation,
  persistPullRequestHeadRepositoryAuthority,
} from "./pull-request-head-authority";
import { pullRequestLocData } from "./pull-request-loc-data";
import { reconcilePullRequestProviderIdentityInTransaction } from "./pull-request-provider-identity";
import {
  acquirePullRequestProviderIdentityLockInTransaction,
  pullRequestProviderLockTxOptions,
} from "./pull-request-provider-lock";

type BranchDetailWithCurrentPr = BranchDetail & {
  currentPullRequestDetail: PullRequestDetail | null;
};

type BranchArtifactRow = Artifact & {
  branch: BranchDetailWithCurrentPr | null;
  pullRequest: PullRequestDetail | null;
};

export type BranchArtifactWithDetail = BranchArtifactRow & {
  created: boolean;
  linkedArtifacts: PullRequestArtifactLinkResult[];
};

export type BranchUpsertWrite = BranchArtifactWithDetail & {
  changedFields: BranchUpsertField[];
};

export type BranchArtifactWriteGuard = (
  tx: TransactionClient
) => Promise<boolean>;

export type UpsertBranchPullRequestInput = {
  githubId: string;
  number: number;
  title: string;
  htmlUrl: string;
  body?: string | null;
  state: GitHubPRStateValue;
  isDraft?: boolean;
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
  authorLogin?: string | null;
  authorProviderUserId?: string | null;
  authorActorType?: GitHubActorType | null;
  githubCreatedAt?: Date | null;
  closedAt?: Date | null;
  mergedAt?: Date | null;
  mergeCommitSha?: string | null;
  headRepositoryObservation?: PullRequestHeadRepositoryObservation;
};

export type UpsertBranchArtifactInput = {
  collectAssigned?: CollectBranchOwnerAssignments;
  organizationId: string;
  repositoryId?: string | null;
  repositoryFullName: string;
  branchName: string;
  defaultBranch?: string | null;
  repositoryDefaultObservation?: PullRequestHeadRepositoryObservation;
  pullRequestRepositoryId?: string | null;
  pullRequestBaseRepositoryFullName?: string;
  projectId: string | null;
  projectFillOnly?: boolean;
  createdById?: string | null;
  baseBranch?: string | null;
  baseBranchSource?: BranchBaseBranchSource | null;
  headSha?: string | null;
  headShaSource?: BranchHeadShaSource | null;
  headShaObservedAt?: Date | null;
  beforeSha?: string | null;
  firstPushedAt?: Date | null;
  pushSource?: BranchPushSource | null;
  isCreate?: boolean;
  isDelete?: boolean;
  deletedAt?: Date | null;
  sourceArtifactId?: string | null;
  sourceLinkOrigin?: ArtifactLinkOrigin;
  pullRequest?: UpsertBranchPullRequestInput | null;
  fetchProvenance?: GitHubFetchProvenance;
};

type SourceArtifactEvidence = {
  createdById: string | null;
};

const branchInclude = {
  branch: { include: { currentPullRequestDetail: true } },
  pullRequest: true,
} as const;

function buildBranchTreeUrl(repositoryFullName: string, branchName: string) {
  return `https://github.com/${repositoryFullName}/tree/${encodeURIComponent(
    branchName
  )}`;
}

async function validateSourceArtifact(
  tx: TransactionClient,
  input: UpsertBranchArtifactInput
): Promise<Result<SourceArtifactEvidence, StatusCode>> {
  if (!input.sourceArtifactId) {
    return Result.ok({ createdById: null, snapshot: null });
  }
  const sourceArtifactBaseWhere: Prisma.ArtifactWhereInput = {
    id: input.sourceArtifactId,
    organizationId: input.organizationId,
    projectId: input.projectId,
    type: ArtifactType.DOCUMENT,
    subtype: {
      in: [
        ArtifactSubtype.PRD,
        ArtifactSubtype.IMPLEMENTATION_PLAN,
        ArtifactSubtype.FEATURE,
      ],
    },
  };
  const source = await tx.artifact.findFirst({
    where: sourceArtifactBaseWhere,
    select: {
      createdById: true,
      document: { select: { repositorySnapshot: true } },
    },
  });
  if (!source) {
    return Result.err(Status.Forbidden);
  }
  const snapshot = parseStoredSnapshot(source.document?.repositorySnapshot);
  const evidence = { createdById: source.createdById ?? null };
  if (!snapshot || snapshot.repositories.length === 0) {
    return Result.ok(evidence);
  }
  const authorizedRepositoryFullName =
    input.pullRequest &&
    input.pullRequestRepositoryId &&
    input.pullRequestBaseRepositoryFullName
      ? input.pullRequestBaseRepositoryFullName
      : input.repositoryFullName;
  const allowed = snapshot.repositories.some(
    (repo: { fullName: string }) =>
      normalizeRepoFullName(repo.fullName) ===
      normalizeRepoFullName(authorizedRepositoryFullName)
  );
  if (allowed) {
    return Result.ok(evidence);
  }
  return Result.err(Status.Forbidden);
}

function resolvePushState(
  input: Pick<UpsertBranchArtifactInput, "firstPushedAt" | "pushSource">,
  existing: { firstPushedAt: Date | null; pushSource: string | null } | null
): { firstPushedAt: Date; pushSource: string | null } | null {
  const incoming = input.firstPushedAt;
  if (!incoming) {
    return null;
  }
  if (existing?.firstPushedAt && existing.firstPushedAt <= incoming) {
    return null;
  }
  return {
    firstPushedAt: incoming,
    pushSource: input.pushSource ?? existing?.pushSource ?? null,
  };
}

function buildBranchCreateData(
  input: UpsertBranchArtifactInput,
  createdById: string | null,
  headTransition: HeadTransitionResult,
  base: {
    baseBranch: string | null;
    baseBranchSource: BranchBaseBranchSource | null;
  },
  fileCacheStatus: BranchFileCacheStatus,
  status: GitHubPRStateValue,
  deletedAt: Date | null
): Prisma.ArtifactUncheckedCreateInput {
  return {
    type: ArtifactType.BRANCH,
    organizationId: input.organizationId,
    projectId: input.projectId,
    createdById,
    name: input.branchName,
    status,
    externalUrl: buildBranchTreeUrl(input.repositoryFullName, input.branchName),
    branch: {
      create: {
        organizationId: input.organizationId,
        repositoryId: input.repositoryId,
        repositoryFullName: normalizeRepoFullName(input.repositoryFullName),
        branchName: input.branchName,
        baseBranch: base.baseBranch,
        baseBranchSource: base.baseBranchSource,
        headSha: headTransition.headSha,
        headShaSource: headTransition.headShaSource,
        headShaObservedAt: headTransition.headShaObservedAt,
        lastPushBeforeSha: headTransition.lastPushBeforeSha,
        ...(resolvePushState(input, null) ?? {}),
        deletedAt,
        checksStatus: ChecksStatus.UNKNOWN,
        fileCacheStatus,
        syncStatus: BranchSyncStatus.Idle,
        ...gitHubFetchProvenanceData(input.fetchProvenance),
      },
    },
  };
}

function pullRequestBaseRef(
  input: Pick<UpsertBranchArtifactInput, "baseBranch" | "baseBranchSource">
): string | null {
  return input.baseBranchSource === BranchBaseBranchSource.PullRequestBase
    ? input.baseBranch || null
    : null;
}

async function upsertCurrentPullRequestDetail(
  tx: TransactionClient,
  artifactId: string,
  organizationId: string,
  repositoryId: string,
  repositoryFullName: string,
  input: UpsertBranchPullRequestInput,
  fetchProvenance: GitHubFetchProvenance | undefined,
  headRef: { name: string; oid: string | null },
  baseRefName: string | null
) {
  const detailId = randomUUID();
  const provenance = gitHubFetchProvenanceData(fetchProvenance);
  const existingPullRequestDetailId =
    await reconcilePullRequestProviderIdentityInTransaction(tx, {
      organizationId,
      repositoryId,
      repositoryFullName,
      githubId: input.githubId,
      number: input.number,
    });
  if (existingPullRequestDetailId) {
    await relinkPullRequestBranchInTransaction(tx, {
      organizationId,
      pullRequestDetailId: existingPullRequestDetailId,
      branchArtifactId: artifactId,
      repositoryFullName,
      pullRequestNumber: input.number,
    });
  }
  const detail = await tx.pullRequestDetail.upsert({
    where: { githubId: input.githubId },
    create: {
      id: detailId,
      branchArtifactId: artifactId,
      organizationId,
      repositoryId,
      githubId: input.githubId,
      number: input.number,
      title: input.title,
      htmlUrl: input.htmlUrl,
      body: input.body ?? null,
      prState: input.state,
      isDraft: input.isDraft ?? false,
      ...pullRequestLocData(input),
      isCurrent: true,
      githubCreatedAt: input.githubCreatedAt ?? null,
      closedAt: input.closedAt ?? null,
      mergedAt: input.mergedAt ?? null,
      mergeCommitSha: input.mergeCommitSha ?? null,
      authorLogin: input.authorLogin ?? null,
      authorProviderUserId: input.authorProviderUserId ?? null,
      authorActorType: input.authorActorType ?? null,
      baseRefName,
      ...provenance,
    },
    update: {
      title: input.title,
      htmlUrl: input.htmlUrl,
      body: input.body ?? null,
      prState: input.state,
      isDraft: input.isDraft ?? false,
      ...pullRequestLocData(input),
      isCurrent: true,
      githubCreatedAt: input.githubCreatedAt ?? null,
      closedAt: input.closedAt ?? null,
      mergedAt: input.mergedAt ?? null,
      mergeCommitSha: input.mergeCommitSha ?? null,
      ...pullRequestAuthorUpdateData(input),
      ...(baseRefName === null ? {} : { baseRefName }),
      ...provenance,
    },
    select: { id: true, branchArtifactId: true },
  });
  await ensurePullRequestAuthorIdentity(tx, {
    organizationId,
    githubId: input.githubId,
    authorProviderUserId: input.authorProviderUserId,
    authorLogin: input.authorLogin,
    authorActorType: input.authorActorType,
  });
  await tx.pullRequestDetail.updateMany({
    where: {
      organizationId,
      branchArtifactId: artifactId,
      isCurrent: true,
      id: { not: detail.id },
    },
    data: { isCurrent: false },
  });
  if (detail.branchArtifactId !== artifactId) {
    throw new Error("pull request Branch ownership changed during upsert");
  }
  const pointed = await tx.branchDetail.updateMany({
    where: { artifactId, organizationId },
    data: { currentPullRequestDetailId: detail.id },
  });
  if (pointed.count !== 1) {
    throw new Error("pull request current pointer changed during upsert");
  }
  await persistPullRequestHeadRepositoryAuthority(
    tx,
    { organizationId, pullRequestDetailId: detail.id },
    input.headRepositoryObservation,
    headRef
  );
}

async function createBranchArtifact(
  tx: TransactionClient,
  input: UpsertBranchArtifactInput,
  createdById: string | null
): Promise<Result<BranchArtifactRow, StatusCode>> {
  const base = resolveBaseProvenance(
    {
      baseBranch: input.baseBranch,
      baseBranchSource: input.baseBranchSource,
    },
    null
  );
  const headTransition = applyHeadTransition(
    {
      headSha: input.headSha,
      headShaSource: input.headShaSource,
      beforeSha: input.beforeSha,
      observedAt: input.headShaObservedAt,
      isCreate: input.isCreate,
    },
    null
  );
  const status = decideBranchStatus({
    isDelete: input.isDelete,
    pullRequestState: input.pullRequest?.state ?? null,
  });
  const deleteTransition = applyDeleteTransition({
    isDelete: input.isDelete,
    deletedAt: input.deletedAt,
    currentStatus: status,
    beforeSha: input.beforeSha,
  });
  const cacheSchedule = scheduleFileChangeCacheRefresh({
    isDelete: input.isDelete,
    headTransition,
  });
  const created = await tx.artifact.create({
    data: buildBranchCreateData(
      input,
      createdById,
      headTransition,
      base,
      cacheSchedule.fileCacheStatus ?? BranchFileCacheStatus.Absent,
      deleteTransition?.status ?? status,
      deleteTransition?.deletedAt ?? null
    ),
    include: branchInclude,
  });
  const pullRequestRepositoryId = resolvePullRequestRepositoryId(input);
  if (input.pullRequest && pullRequestRepositoryId) {
    await upsertCurrentPullRequestDetail(
      tx,
      created.id,
      input.organizationId,
      pullRequestRepositoryId,
      input.repositoryFullName,
      input.pullRequest,
      input.fetchProvenance,
      { name: input.branchName, oid: input.headSha ?? null },
      pullRequestBaseRef(input)
    );
  }
  return rereadBranchArtifact(tx, created.id);
}

async function updateBranchArtifact(
  tx: TransactionClient,
  artifactId: string,
  input: UpsertBranchArtifactInput,
  createdById: string | null,
  existing: BranchDetail,
  currentArtifact: { createdById: string | null; status: string | null }
): Promise<Result<BranchArtifactRow, StatusCode>> {
  if (input.firstPushedAt && input.pushSource) {
    await stampBranchFirstPush(
      tx,
      artifactId,
      input.firstPushedAt,
      input.pushSource
    );
  }
  const base = resolveBaseProvenance(
    {
      baseBranch: input.baseBranch,
      baseBranchSource: input.baseBranchSource,
    },
    {
      baseBranch: existing.baseBranch,
      baseBranchSource: parseBranchBaseBranchSource(existing.baseBranchSource),
    }
  );
  const headTransition = applyHeadTransition(
    {
      headSha: input.headSha,
      headShaSource: input.headShaSource,
      beforeSha: input.beforeSha,
      observedAt: input.headShaObservedAt,
      isCreate: input.isCreate,
    },
    {
      headSha: existing.headSha,
      headShaSource: parseBranchHeadShaSource(existing.headShaSource),
      headShaObservedAt: existing.headShaObservedAt,
      lastPushBeforeSha: existing.lastPushBeforeSha,
      deletedAt: existing.deletedAt,
    }
  );
  if (!headTransition.accepted) {
    return Result.err(Status.Conflict);
  }

  const deleteTransition = applyDeleteTransition({
    isDelete: input.isDelete,
    deletedAt: input.deletedAt,
    currentStatus: currentArtifact.status,
    beforeSha: input.beforeSha,
    currentHeadSha: existing.headSha,
    currentHeadShaObservedAt: existing.headShaObservedAt,
  });
  if (input.isDelete && !deleteTransition) {
    return Result.err(Status.Conflict);
  }
  const cacheSchedule = scheduleFileChangeCacheRefresh({
    isDelete: input.isDelete,
    headTransition,
  });
  const shouldClearDeletedAt =
    headTransition.reason === "recreated_after_delete";
  const status = resolveUpdateBranchStatus({
    deleteTransition,
    shouldClearDeletedAt,
    pullRequestState: input.pullRequest?.state ?? null,
    currentStatus: currentArtifact.status,
  });

  await tx.artifact.update({
    where: { id: artifactId },
    data: {
      name: input.branchName,
      status,
      externalUrl: buildBranchTreeUrl(
        input.repositoryFullName,
        input.branchName
      ),
      ...branchProjectUpdateData(input),
      ...(createdById && !currentArtifact.createdById ? { createdById } : {}),
    },
    select: { id: true },
  });
  await fillBranchProject(tx, artifactId, input);
  await tx.branchDetail.update({
    where: { artifactId },
    data: {
      baseBranch: base.baseBranch,
      baseBranchSource: base.baseBranchSource,
      headSha: headTransition.headSha,
      headShaSource: headTransition.headShaSource,
      headShaObservedAt: headTransition.headShaObservedAt,
      lastPushBeforeSha: headTransition.lastPushBeforeSha,
      deletedAt: resolveDeletedAtUpdate(deleteTransition, shouldClearDeletedAt),
      ...(input.repositoryId ? { repositoryId: input.repositoryId } : {}),
      ...gitHubFetchProvenanceData(input.fetchProvenance),
      ...(cacheSchedule.fileCacheStatus
        ? { fileCacheStatus: cacheSchedule.fileCacheStatus }
        : {}),
    },
    select: { artifactId: true },
  });
  if (existing.headSha !== headTransition.headSha) {
    await invalidateBranchStatusChecksForHeadChange(tx, artifactId);
  }
  const pullRequestRepositoryId =
    input.pullRequestRepositoryId ?? input.repositoryId;
  if (input.pullRequest && pullRequestRepositoryId) {
    await upsertCurrentPullRequestDetail(
      tx,
      artifactId,
      input.organizationId,
      pullRequestRepositoryId,
      input.repositoryFullName,
      input.pullRequest,
      input.fetchProvenance,
      { name: input.branchName, oid: input.headSha ?? null },
      pullRequestBaseRef(input)
    );
  }
  return rereadBranchArtifact(tx, artifactId);
}

async function rereadBranchArtifact(
  tx: TransactionClient,
  artifactId: string
): Promise<Result<BranchArtifactRow, StatusCode>> {
  const artifact = await tx.artifact.findUnique({
    where: { id: artifactId },
    include: branchInclude,
  });
  return artifact
    ? Result.ok({
        ...artifact,
        pullRequest:
          artifact.pullRequest ??
          artifact.branch?.currentPullRequestDetail ??
          null,
      })
    : Result.err(Status.NotFound);
}

async function upsertBranchArtifact(
  input: UpsertBranchArtifactInput,
  recordWritten?: RecordWriteInTransaction<BranchUpsertWrite>
): Promise<Result<BranchArtifactWithDetail, StatusCode>> {
  const result = await runUpsertBranchArtifact(input, undefined, recordWritten);
  if (!result) {
    throw new Error("Unguarded Branch upsert was unexpectedly rejected");
  }
  if (result.ok) {
    indexBranchArtifactAfterCommit(result.value);
  }
  return result;
}

async function upsertBranchArtifactGuarded(
  input: UpsertBranchArtifactInput,
  guard: BranchArtifactWriteGuard
): Promise<Result<BranchArtifactWithDetail, StatusCode> | null> {
  const result = await runUpsertBranchArtifact(input, guard);
  if (result?.ok) {
    indexBranchArtifactAfterCommit(result.value);
  }
  return result;
}

function runUpsertBranchArtifact(
  input: UpsertBranchArtifactInput,
  guard?: BranchArtifactWriteGuard,
  recordWritten?: RecordWriteInTransaction<BranchUpsertWrite>
): Promise<Result<BranchArtifactWithDetail, StatusCode> | null> {
  return upsertBranchArtifactOnce(input, guard, recordWritten).catch(
    (error) => {
      if (getPrismaErrorCode(error) !== "P2002") {
        throw error;
      }
      return upsertBranchArtifactOnce(input, guard, recordWritten);
    }
  );
}

async function upsertBranchArtifactOnce(
  input: UpsertBranchArtifactInput,
  guard?: BranchArtifactWriteGuard,
  recordWritten?: RecordWriteInTransaction<BranchUpsertWrite>
): Promise<Result<BranchArtifactWithDetail, StatusCode> | null> {
  const takesProviderLock = Boolean(
    input.pullRequest && resolvePullRequestRepositoryId(input)
  );
  const assigned: BranchOwnerAssignment[] = [];
  const result = await withDb.tx<Result<
    BranchArtifactWithDetail,
    StatusCode
  > | null>(
    async (tx) => {
      if (guard && !(await guard(tx))) {
        return null;
      }
      const eligibility = await resolveCloudBranchWriteEligibility(tx, input);
      if (eligibility.kind === "not_materialized") {
        return Result.err(Status.BadRequest);
      }
      const sourceResult = await validateSourceArtifact(tx, input);
      if (!sourceResult.ok) {
        return sourceResult;
      }
      const createdById = input.createdById ?? sourceResult.value.createdById;
      const pullRequestRepositoryId = resolvePullRequestRepositoryId(input);
      if (input.pullRequest && pullRequestRepositoryId) {
        await acquirePullRequestProviderIdentityLockInTransaction(tx, {
          organizationId: input.organizationId,
          repositoryFullName:
            input.pullRequestBaseRepositoryFullName ?? input.repositoryFullName,
          number: input.pullRequest.number,
        });
      }

      const existing = await tx.branchDetail.findUnique({
        where: {
          organizationId_repositoryFullName_branchName: {
            organizationId: input.organizationId,
            repositoryFullName: normalizeRepoFullName(input.repositoryFullName),
            branchName: input.branchName,
          },
        },
        include: {
          artifact: {
            select: { createdById: true, status: true, projectId: true },
          },
        },
      });

      const result = existing
        ? await updateBranchArtifact(
            tx,
            existing.artifactId,
            input,
            createdById,
            existing,
            existing.artifact
          )
        : await createBranchArtifact(tx, input, createdById);

      if (!result.ok) {
        return result;
      }
      const sourceLinkAdded =
        recordWritten !== undefined &&
        existing !== null &&
        (await addsBranchSourceLink(
          tx,
          input.sourceArtifactId,
          result.value.id
        ));
      const linkedArtifacts = await writeBranchSourceLink(tx, {
        organizationId: input.organizationId,
        sourceArtifactId: input.sourceArtifactId ?? null,
        branchArtifactId: result.value.id,
        origin: input.sourceLinkOrigin,
      });
      await seedBranchOwners(
        tx,
        input.organizationId,
        [result.value.id],
        (rows) => assigned.push(...rows)
      );
      const written = {
        ...result.value,
        created: !existing,
        linkedArtifacts,
      };
      await recordWritten?.(tx, {
        ...written,
        changedFields: existing
          ? branchUpsertChangedFields(
              { projectId: existing.artifact.projectId, branch: existing },
              result.value,
              sourceLinkAdded
            )
          : [],
      });
      return Result.ok(written);
    },
    takesProviderLock ? pullRequestProviderLockTxOptions : undefined
  );
  if (input.collectAssigned) {
    input.collectAssigned(assigned);
  } else {
    dispatchInferredOwnershipNotifications(input.organizationId, assigned);
  }
  return result;
}

function resolvePullRequestRepositoryId(
  input: UpsertBranchArtifactInput
): string | null {
  return input.pullRequestRepositoryId ?? input.repositoryId ?? null;
}

export const branchService = {
  upsertBranchArtifact,
  upsertBranchArtifactGuarded,
  deleteBranchArtifact,
};

function pullRequestAuthorUpdateData(input: UpsertBranchPullRequestInput) {
  return {
    ...(input.authorLogin === undefined
      ? {}
      : { authorLogin: input.authorLogin }),
    ...(input.authorProviderUserId === undefined
      ? {}
      : { authorProviderUserId: input.authorProviderUserId }),
    ...(input.authorActorType === undefined
      ? {}
      : { authorActorType: input.authorActorType }),
  };
}

function branchProjectUpdateData(input: UpsertBranchArtifactInput): {
  projectId?: string;
} {
  return input.projectId && !input.projectFillOnly
    ? { projectId: input.projectId }
    : {};
}

async function fillBranchProject(
  tx: TransactionClient,
  artifactId: string,
  input: UpsertBranchArtifactInput
): Promise<void> {
  if (!(input.projectId && input.projectFillOnly)) {
    return;
  }
  await tx.artifact.updateMany({
    where: { id: artifactId, projectId: null },
    data: { projectId: input.projectId },
  });
}
