import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { GitHubCredentialKind } from "@repo/api/src/types/github";
import {
  GitHubFetchMechanism,
  GitHubFetchTrigger,
  type GitHubReadModelPullRequest,
  GitHubSyncResultReason,
} from "@repo/api/src/types/github-read-model";
import { type Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitBranchDetailChanged } from "@/app/branches/branch-detail-signal";
import {
  type BranchOwnerAssignment,
  seedBranchOwners,
} from "@/app/branches/branch-owner-seed/branch-owner-seed";
import {
  type BranchPullRequestProjectionInput,
  buildPullRequestDetailUpdate,
} from "@/app/branches/github-projection-writer";
import { ensurePullRequestAuthorIdentity } from "@/app/branches/pull-request-author-identity";
import { persistPullRequestProviderFailure } from "@/app/branches/pull-request-authority-producer";
import {
  needsGitHubHeadRefile,
  type PullRequestFiling,
  pullRequestGitHubHead,
} from "@/app/branches/pull-request-github-head-filing";
import { refilePullRequestUnderGitHubHead } from "@/app/branches/pull-request-github-head-refile";
import {
  persistPullRequestHeadRepositoryAuthority,
  pullRequestHeadRepositoryObservation,
} from "@/app/branches/pull-request-head-authority";
import { observePullRequestTargetConflict } from "@/app/branches/pull-request-target-conflict-observer";
import { fetchCredentialTypeFromKind } from "@/lib/github-fetch-provenance";
import { dispatchInferredOwnershipNotifications } from "@/lib/ownership-notifications";

type ReconcileContext = {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  credentialKind: GitHubCredentialKind;
  credentialOwnerId: string | null;
  fetchTrigger?: GitHubFetchTrigger;
  now: Date;
  detailTargets?: ReadonlyMap<number, ReconcileTarget>;
};

export async function writeReconciledPullRequest(
  pullRequest: GitHubReadModelPullRequest,
  context: ReconcileContext
): Promise<boolean> {
  const detailTargets =
    context.detailTargets ??
    (await resolveReconcileTargets([pullRequest.number], context));
  const previous = detailTargets.get(pullRequest.number);
  if (!previous) {
    return false;
  }
  const detailId = previous.id;
  const data = reconciledPullRequestDetailData(pullRequest, context);
  const fetchedUpdatedAt = pullRequest.updatedAt
    ? new Date(pullRequest.updatedAt)
    : null;
  const awaitsRefile = needsGitHubHeadRefile(
    {
      repositoryFullName: context.repositoryFullName,
      branch: previous.filedBranch,
    },
    pullRequestGitHubHead(pullRequest)
  );
  const assigned: BranchOwnerAssignment[] = [];
  const result = await withDb.tx(async (db) => {
    const updated = await db.pullRequestDetail.updateManyAndReturn({
      where: {
        id: detailId,
        organizationId: context.organizationId,
        ...(fetchedUpdatedAt
          ? {
              OR: [
                { githubUpdatedAt: null },
                { githubUpdatedAt: { lte: fetchedUpdatedAt } },
              ],
            }
          : {}),
      },
      data,
      select: { branchArtifactId: true },
    });
    const written = updated[0];
    if (written) {
      await ensurePullRequestAuthorIdentity(db, {
        organizationId: context.organizationId,
        githubId: pullRequest.githubId,
        authorProviderUserId: pullRequest.authorProviderUserId,
        authorLogin: pullRequest.author,
        authorActorType: pullRequest.authorActorType,
      });
      if (
        written.branchArtifactId &&
        written.branchArtifactId === previous.branchArtifactId &&
        !awaitsRefile
      ) {
        await seedBranchOwners(
          db,
          context.organizationId,
          [written.branchArtifactId],
          (rows) => assigned.push(...rows)
        );
      }
      if (
        written.branchArtifactId &&
        (written.branchArtifactId !== previous.branchArtifactId ||
          !fetchedUpdatedAt ||
          previous.githubUpdatedAt?.getTime() !== fetchedUpdatedAt.getTime())
      ) {
        await emitBranchDetailChanged(
          db,
          context.organizationId,
          written.branchArtifactId
        );
      }
    }
    return { count: updated.length };
  });
  dispatchInferredOwnershipNotifications(context.organizationId, assigned);
  if (result.count > 0) {
    await observePullRequestTargetConflict({
      organizationId: context.organizationId,
      pullRequestDetailId: detailId,
      providerPullRequestId: pullRequest.githubId,
      prState: pullRequest.state,
      observedAt: context.now,
      targetRef: pullRequest.baseBranch,
      headSha: pullRequest.headSha,
      targetSha: pullRequest.baseSha,
      targetMergeability: pullRequest.targetMergeability,
    });
    try {
      await withDb((db) =>
        persistPullRequestHeadRepositoryAuthority(
          db,
          {
            organizationId: context.organizationId,
            pullRequestDetailId: detailId,
          },
          pullRequestHeadRepositoryObservation(pullRequest),
          { name: pullRequest.headBranch, oid: pullRequest.headSha }
        )
      );
    } catch (error) {
      log.error("reconcile_pull_request_head_authority_write_failed", {
        organizationId: context.organizationId,
        repositoryFullName: context.repositoryFullName,
        pullRequestDetailId: detailId,
        pullRequestNumber: pullRequest.number,
        error: parseError(error),
      });
    }
    if (awaitsRefile) {
      await refilePullRequestUnderGitHubHead(
        context.organizationId,
        detailId,
        pullRequest
      );
    }
  }
  return result.count > 0;
}

export async function writeReconciledPullRequestFailures(input: {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  pullRequestNumbers: number[];
  result: Parameters<typeof persistPullRequestProviderFailure>[2];
  provenance: Parameters<typeof persistPullRequestProviderFailure>[3];
}): Promise<number> {
  if (input.pullRequestNumbers.length === 0) {
    return 0;
  }
  const rows = await readReconcileTargetRows(input.pullRequestNumbers, input);
  let written = 0;
  for (const row of rows) {
    if (await writeOnePullRequestFailure(row.id, input.organizationId, input)) {
      written += 1;
    }
  }
  return written;
}

async function writeOnePullRequestFailure(
  pullRequestDetailId: string,
  organizationId: string,
  input: {
    repositoryFullName: string;
    result: Parameters<typeof persistPullRequestProviderFailure>[2];
    provenance: Parameters<typeof persistPullRequestProviderFailure>[3];
  }
): Promise<boolean> {
  try {
    return await withDb((db) =>
      persistPullRequestProviderFailure(
        db,
        { organizationId, pullRequestDetailId },
        input.result,
        input.provenance
      )
    );
  } catch (error) {
    log.warn("reconcile_pull_request_provider_failure_write_failed", {
      organizationId,
      repositoryFullName: input.repositoryFullName,
      pullRequestDetailId,
      error: parseError(error),
    });
    return false;
  }
}

function buildReconcileProjectionInput(
  pullRequest: GitHubReadModelPullRequest,
  context: ReconcileContext
): BranchPullRequestProjectionInput {
  return {
    organizationId: context.organizationId,
    repositoryId: context.repositoryId,
    repositoryFullName: normalizeRepoFullName(context.repositoryFullName),
    githubId: pullRequest.githubId,
    number: pullRequest.number,
    title: pullRequest.title,
    htmlUrl: pullRequest.htmlUrl,
    headBranch: pullRequest.headBranch,
    baseBranch: pullRequest.baseBranch,
    headSha: pullRequest.headSha,
    prState: pullRequest.state,
    isDraft: pullRequest.isDraft,
    additions: pullRequest.additions ?? undefined,
    deletions: pullRequest.deletions ?? undefined,
    changedFiles: pullRequest.changedFiles ?? undefined,
    githubCreatedAt: pullRequest.openedAt
      ? new Date(pullRequest.openedAt)
      : undefined,
    githubUpdatedAt: pullRequest.updatedAt
      ? new Date(pullRequest.updatedAt)
      : undefined,
    headRefOid: pullRequest.headSha ?? undefined,
    authorLogin: measuredAuthorLogin(pullRequest),
    authorProviderUserId: pullRequest.authorProviderUserId,
    authorActorType: pullRequest.authorActorType,
    verifiedAt: context.now,
    headRepositoryObservation:
      pullRequestHeadRepositoryObservation(pullRequest),
    closedAt: pullRequest.closedAt ? new Date(pullRequest.closedAt) : null,
    mergedAt: pullRequest.mergedAt ? new Date(pullRequest.mergedAt) : null,
    mergeCommitSha: pullRequest.mergeCommitSha ?? null,
    fetchProvenance: {
      credentialType: fetchCredentialTypeFromKind(context.credentialKind),
      credentialOwnerId: context.credentialOwnerId,
      mechanism: GitHubFetchMechanism.Graphql,
      trigger: context.fetchTrigger ?? GitHubFetchTrigger.Backfill,
      observedAt: context.now,
      resultReason: GitHubSyncResultReason.Success,
    },
  };
}

export function reconciledPullRequestDetailData(
  pullRequest: GitHubReadModelPullRequest,
  context: ReconcileContext
): Prisma.PullRequestDetailUncheckedUpdateInput {
  return buildPullRequestDetailUpdate(
    buildReconcileProjectionInput(pullRequest, context),
    { setCurrent: false }
  );
}

async function readReconcileTargetRows(
  numbers: readonly number[],
  context: Pick<
    ReconcileContext,
    "organizationId" | "repositoryId" | "repositoryFullName"
  >
): Promise<ReconcileTarget[]> {
  const distinct = [...new Set(numbers)];
  if (distinct.length === 0) {
    return [];
  }
  const scope = context.repositoryId
    ? { repositoryId: context.repositoryId }
    : {
        repositoryFullName: normalizeRepoFullName(context.repositoryFullName),
        repositoryId: null,
      };
  const rows = await withDb((db) =>
    db.pullRequestDetail.findMany({
      where: {
        organizationId: context.organizationId,
        ...scope,
        number: { in: distinct },
      },
      orderBy: { id: "asc" },
      select: {
        id: true,
        number: true,
        branchArtifact: {
          select: {
            branch: { select: { branchName: true, repositoryFullName: true } },
          },
        },
        branchArtifactId: true,
        githubUpdatedAt: true,
      },
    })
  );
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    filedBranch: row.branchArtifact.branch,
    branchArtifactId: row.branchArtifactId,
    githubUpdatedAt: row.githubUpdatedAt,
  }));
}

export async function resolveReconcileTargets(
  numbers: readonly number[],
  context: Pick<
    ReconcileContext,
    "organizationId" | "repositoryId" | "repositoryFullName"
  >
): Promise<ReadonlyMap<number, ReconcileTarget>> {
  const rows = await readReconcileTargetRows(numbers, context);
  const byNumber = new Map<number, ReconcileTarget>();
  for (const row of rows) {
    if (!byNumber.has(row.number)) {
      byNumber.set(row.number, row);
    }
  }
  return byNumber;
}
function measuredAuthorLogin(
  pullRequest: Pick<
    GitHubReadModelPullRequest,
    "author" | "authorActorType" | "authorProviderUserId"
  >
): string | null | undefined {
  if (
    pullRequest.authorProviderUserId === null ||
    pullRequest.authorActorType === null
  ) {
    return pullRequest.author;
  }
  return pullRequest.author ?? undefined;
}

type ReconcileTarget = {
  filedBranch: PullRequestFiling["branch"];
  id: string;
  number: number;
  branchArtifactId: string | null;
  githubUpdatedAt: Date | null;
};
