import { BranchBaseBranchSource } from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  type GitHubFetchCredentialType,
  GitHubFetchTrigger,
  type GitHubReadModelPullRequest,
} from "@repo/api/src/types/github-read-model";
import { type TransactionClient, withDb } from "@repo/database";
import type {
  GitHubPullRequestReview,
  StatusCheckRollupResult,
} from "@repo/github";
import type { BranchActivityAtomBatchRecord } from "@/app/branches/branch-activity-evidence-batch";
import {
  type BranchOwnerAssignment,
  type CollectBranchOwnerAssignments,
  seedBranchOwners,
} from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { writeExistingBranchPullRequestProjection } from "@/app/branches/github-projection-writer";
import { pullRequestHeadRepositoryObservation } from "@/app/branches/pull-request-head-authority";
import {
  buildPullRequestLifecycleActivityRecords,
  persistPullRequestLifecycleActivityRecordsInTransaction,
} from "@/app/branches/pull-request-lifecycle-activity";
import { pullRequestProviderLockHolderTxOptions } from "@/app/branches/pull-request-provider-lock";
import { persistBranchStatusChecksFromRollup } from "@/lib/branch-status-checks";
import {
  backfillFetchProvenance,
  type GitHubFetchProvenance,
  gitHubFetchProvenanceData,
  graphqlFetchProvenance,
} from "@/lib/github-fetch-provenance";
import { dispatchInferredOwnershipNotifications } from "@/lib/ownership-notifications";
import { recomputeAndUpdateAggregate } from "@/lib/review-decision-utils";
import { keepLatestReviewPerAuthor } from "./backfill-desired-projection";
import {
  type LifecycleBranch,
  type LifecyclePullRequest,
  predictBackfillLifecycleProjectionDiff,
} from "./backfill-lifecycle-projection-diff";
import type {
  GitHubBackfillProjectionDiff,
  GitHubBackfillProjectionScope,
  GitHubBackfillPullRequestMetadata,
} from "./backfill-projection-contract";
import {
  addMetadataDiff,
  emptyProjectionDiff,
  incrementIncomingMetadataBlastRadius,
  incrementWriteDiff,
} from "./backfill-projection-diff-counter";
import { parseNullableDate } from "./backfill-projection-helpers";
import {
  type BackfillProjectionReadScope,
  backfillExistingPullRequestWhere,
  backfillPullRequestSelect,
  loadBackfillBranchesByName,
  openBackfillProjectionReads,
} from "./backfill-projection-reads";
import { persistLatestGitHubPRReview } from "./pr-review-projection";

export type GitHubBackfillRepository = {
  id: string | null;
  fullName: string;
};

export type GitHubBackfillCredential = {
  type: GitHubFetchCredentialType;
  ownerId: string | null;
};

export type GitHubBackfillProjectionInput = {
  organizationId: string;
  repository: GitHubBackfillRepository;
  pullRequests: readonly GitHubReadModelPullRequest[];
  pullRequestMetadata?: readonly GitHubBackfillPullRequestMetadata[];
};

export type WriteGitHubBackfillProjectionInput =
  GitHubBackfillProjectionInput & {
    credential: GitHubBackfillCredential;
    onPullRequestProjected?: (pullRequest: {
      number: number;
      pullRequestDetailId: string;
    }) => void;
  };

export const githubBackfillProjectionWriter = {
  diff(input: GitHubBackfillProjectionInput) {
    return withDb((db) => diffGitHubBackfillProjection(db, input));
  },
  async write(input: WriteGitHubBackfillProjectionInput) {
    const assigned: BranchOwnerAssignment[] = [];
    const result = await withDb.tx(
      (tx) =>
        writeGitHubBackfillProjection(tx, input, (rows) =>
          assigned.push(...rows)
        ),
      pullRequestProviderLockHolderTxOptions
    );
    dispatchInferredOwnershipNotifications(input.organizationId, assigned);
    return result;
  },
};

async function diffGitHubBackfillProjection(
  db: TransactionClient,
  input: GitHubBackfillProjectionInput
): Promise<GitHubBackfillProjectionDiff> {
  const scope = backfillProjectionReadScope(input);
  const branchesByName = await loadBackfillBranchesByName(
    db,
    scope,
    input.pullRequests
  );
  const existingPrs = await db.pullRequestDetail.findMany({
    where: {
      ...backfillExistingPullRequestWhere(scope),
      number: {
        in: input.pullRequests.map((pullRequest) => pullRequest.number),
      },
      branchArtifact: { organizationId: input.organizationId },
    },
    select: backfillPullRequestSelect,
    orderBy: { id: "asc" },
  });
  const prsByNumber = existingPullRequestsByNumber(existingPrs);
  const metadataByNumber = buildMetadataByNumber(input.pullRequestMetadata);
  const diff = emptyProjectionDiff();
  const lifecycleBranches: LifecycleBranch[] = [];
  const lifecycleExistingPullRequests: LifecyclePullRequest[] = [];

  for (const pullRequest of input.pullRequests) {
    const branch = branchesByName.get(pullRequest.headBranch);
    if (!branch) {
      diff.skippedBranchCount += 1;
      continue;
    }
    const existingPr = prsByNumber.get(pullRequest.number);
    if (!(existingPr || input.repository.id)) {
      diff.skippedBranchCount += 1;
      continue;
    }
    lifecycleBranches.push(branch);
    if (existingPr) {
      lifecycleExistingPullRequests.push(existingPr);
    }
    incrementWriteDiff(diff, branch, existingPr ?? null, pullRequest);
    if (branch.currentPullRequestDetailId !== existingPr?.id) {
      diff.branchProjectionChangeCount += 1;
    }
    const metadata = metadataByNumber.get(pullRequest.number);
    if (!metadata) {
      continue;
    }
    if (!existingPr) {
      incrementIncomingMetadataBlastRadius(diff, metadata);
      continue;
    }
    await addMetadataDiff(
      db,
      diff,
      {
        organizationId: input.organizationId,
        repositoryId: input.repository.id,
        branchArtifactId: branch.artifactId,
        pullRequestDetailId: existingPr.id,
        pullNumber: pullRequest.number,
        headSha: pullRequest.headSha,
      },
      metadata
    );
  }

  const lifecycleDiff = await predictBackfillLifecycleProjectionDiff(db, {
    organizationId: input.organizationId,
    pullRequests: input.pullRequests,
    branches: lifecycleBranches,
    existingPullRequests: lifecycleExistingPullRequests,
  });
  Object.assign(diff, lifecycleDiff);

  return diff;
}

async function writeGitHubBackfillProjection(
  tx: TransactionClient,
  input: WriteGitHubBackfillProjectionInput,
  collectAssigned: CollectBranchOwnerAssignments
): Promise<GitHubBackfillProjectionDiff> {
  const diff = emptyProjectionDiff();
  const provenance = backfillWriteProvenance(input.credential);
  const metadataByNumber = buildMetadataByNumber(input.pullRequestMetadata);
  const lifecycleRecords: BranchActivityAtomBatchRecord[] = [];
  const lifecycleBranches: LifecycleBranch[] = [];
  const lifecycleExistingPullRequests: LifecyclePullRequest[] = [];
  const reads = await openBackfillProjectionReads(
    tx,
    backfillProjectionReadScope(input),
    input.pullRequests
  );
  for (const pullRequest of input.pullRequests) {
    const { branch, existing } = await reads.resolve(pullRequest);
    if (!branch) {
      diff.skippedBranchCount += 1;
      continue;
    }
    if (!(existing || input.repository.id)) {
      diff.skippedBranchCount += 1;
      continue;
    }
    reads.markWritten({ pullRequest, branch, existing });
    lifecycleBranches.push(branch);
    if (existing) {
      lifecycleExistingPullRequests.push(existing);
    }
    incrementWriteDiff(diff, branch, existing, pullRequest);

    const openedAt = parseNullableDate(pullRequest.openedAt);
    const closedAt = parseNullableDate(pullRequest.closedAt);
    const mergedAt = parseNullableDate(pullRequest.mergedAt);
    const prDetail = await writeExistingBranchPullRequestProjection(
      tx,
      {
        branchArtifactId: branch.artifactId,
        pullRequestDetailId: existing?.id ?? null,
        pullRequestBranchArtifactId: existing?.branchArtifactId ?? null,
        currentHeadSha: branch.headSha,
      },
      {
        organizationId: input.organizationId,
        repositoryId: input.repository.id,
        repositoryFullName: normalizeRepoFullName(input.repository.fullName),
        githubId: pullRequest.githubId,
        number: pullRequest.number,
        title: pullRequest.title,
        htmlUrl: pullRequest.htmlUrl,
        headBranch: pullRequest.headBranch,
        baseBranch: pullRequest.baseBranch,
        headSha: pullRequest.headSha,
        prState: pullRequest.state,
        isDraft: pullRequest.isDraft,
        additions: pullRequest.additions,
        deletions: pullRequest.deletions,
        changedFiles: pullRequest.changedFiles,
        checksStatus: pullRequest.checksStatus ?? undefined,
        reviewDecision: pullRequest.reviewDecision,
        headRepositoryObservation:
          pullRequestHeadRepositoryObservation(pullRequest),
        githubCreatedAt: openedAt,
        githubUpdatedAt: parseNullableDate(pullRequest.updatedAt),
        closedAt,
        mergedAt,
        mergeCommitSha: pullRequest.mergeCommitSha,
        fetchProvenance: provenance.backfill,
      }
    );
    lifecycleRecords.push(
      ...buildPullRequestLifecycleActivityRecords({
        organizationId: input.organizationId,
        branchArtifactId: branch.artifactId,
        pullRequestDetailId: prDetail.id,
        openedAt,
        mergedAt,
        closedAt,
      })
    );
    if (branch.currentPullRequestDetailId !== prDetail.id) {
      diff.branchProjectionChangeCount += 1;
    }
    input.onPullRequestProjected?.({
      number: pullRequest.number,
      pullRequestDetailId: prDetail.id,
    });
    await tx.branchDetail.update({
      where: { artifactId: branch.artifactId },
      data: {
        baseBranch: pullRequest.baseBranch || branch.baseBranch,
        baseBranchSource: pullRequest.baseBranch
          ? BranchBaseBranchSource.PullRequestBase
          : branch.baseBranchSource,
        headShaObservedAt: parseNullableDate(pullRequest.updatedAt),
      },
      select: { artifactId: true },
    });
    await writePullRequestMetadata(
      tx,
      {
        organizationId: input.organizationId,
        repositoryId: input.repository.id,
        branchArtifactId: branch.artifactId,
        pullRequestDetailId: prDetail.id,
        pullNumber: pullRequest.number,
        headSha: pullRequest.headSha,
      },
      provenance,
      metadataByNumber.get(pullRequest.number),
      diff
    );
  }
  await seedBranchOwners(
    tx,
    input.organizationId,
    lifecycleBranches.map((branch) => branch.artifactId),
    collectAssigned
  );
  const lifecycleDiff = await predictBackfillLifecycleProjectionDiff(tx, {
    organizationId: input.organizationId,
    pullRequests: input.pullRequests,
    branches: lifecycleBranches,
    existingPullRequests: lifecycleExistingPullRequests,
  });
  Object.assign(diff, lifecycleDiff);
  await persistPullRequestLifecycleActivityRecordsInTransaction(tx, {
    organizationId: input.organizationId,
    records: lifecycleRecords,
  });
  return diff;
}

async function writePullRequestMetadata(
  tx: TransactionClient,
  scope: GitHubBackfillProjectionScope,
  provenance: BackfillWriteProvenance,
  metadata: GitHubBackfillPullRequestMetadata | undefined,
  diff: GitHubBackfillProjectionDiff
): Promise<void> {
  if (!metadata) {
    return;
  }
  await addMetadataDiff(tx, diff, scope, metadata);
  await writeBackfillReviews(
    tx,
    scope.pullRequestDetailId,
    provenance,
    metadata.reviews
  );
  await writeStatusChecks(tx, scope, provenance, metadata.statusCheckRollup);
}

async function writeBackfillReviews(
  tx: TransactionClient,
  pullRequestDetailId: string,
  provenance: BackfillWriteProvenance,
  reviews: readonly GitHubPullRequestReview[]
): Promise<void> {
  const latestByAuthor = keepLatestReviewPerAuthor(reviews);
  if (latestByAuthor.size === 0) {
    return;
  }
  const fetchProvenance = gitHubFetchProvenanceData(provenance.backfill);
  for (const review of latestByAuthor.values()) {
    await persistLatestGitHubPRReview(tx, {
      pullRequestId: pullRequestDetailId,
      githubReviewId: review.githubReviewId,
      authorLogin: review.authorLogin,
      authorAvatarUrl: review.authorAvatarUrl,
      state: review.state,
      body: review.body,
      htmlUrl: review.htmlUrl,
      submittedAt: review.submittedAt,
      ...fetchProvenance,
    });
  }
  await recomputeAndUpdateAggregate(tx, pullRequestDetailId);
}

async function writeStatusChecks(
  tx: TransactionClient,
  scope: GitHubBackfillProjectionScope,
  provenance: BackfillWriteProvenance,
  rollup: StatusCheckRollupResult | null
): Promise<void> {
  if (!(scope.headSha && rollup)) {
    return;
  }
  await persistBranchStatusChecksFromRollup(tx, {
    branchArtifactId: scope.branchArtifactId,
    organizationId: scope.organizationId,
    headSha: scope.headSha,
    rollup,
    fetchProvenance: provenance.statusCheck,
  });
}

function buildMetadataByNumber(
  metadata: readonly GitHubBackfillPullRequestMetadata[] | undefined
): Map<number, GitHubBackfillPullRequestMetadata> {
  return new Map((metadata ?? []).map((entry) => [entry.number, entry]));
}

function backfillProjectionReadScope(
  input: GitHubBackfillProjectionInput
): BackfillProjectionReadScope {
  return {
    organizationId: input.organizationId,
    repository: input.repository,
  };
}

type BackfillWriteProvenance = {
  backfill: GitHubFetchProvenance;
  statusCheck: GitHubFetchProvenance;
};

function backfillWriteProvenance(
  credential: GitHubBackfillCredential
): BackfillWriteProvenance {
  const observedAt = new Date();
  return {
    backfill: backfillFetchProvenance({
      credentialType: credential.type,
      credentialOwnerId: credential.ownerId,
      observedAt,
    }),
    statusCheck: graphqlFetchProvenance({
      trigger: GitHubFetchTrigger.Backfill,
      credentialType: credential.type,
      credentialOwnerId: credential.ownerId,
      observedAt,
    }),
  };
}

/**
 * One row per number, chosen as `findExistingPullRequestDetail` chooses it: the
 * adopted row wins over an un-adopted one, and among un-adopted rows the lowest
 * id wins (the read is ordered by id).
 */
function existingPullRequestsByNumber<
  TRow extends { number: number; repositoryId: string | null },
>(rows: readonly TRow[]): Map<number, TRow> {
  const byNumber = new Map<number, TRow>();
  for (const row of rows) {
    const chosen = byNumber.get(row.number);
    if (
      !chosen ||
      (chosen.repositoryId === null && row.repositoryId !== null)
    ) {
      byNumber.set(row.number, row);
    }
  }
  return byNumber;
}
