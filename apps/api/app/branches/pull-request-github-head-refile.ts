import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { type TransactionClient, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  BranchMaterializationStatus,
  ensureBranchArtifactRow,
} from "@/app/agent-sessions/service/artifact-links/branch-links";
import { resolveRepositoryAuthorityByNames } from "@/app/agent-sessions/service/artifact-links/repository-authority";
import { dispatchInferredOwnershipNotifications } from "@/lib/ownership-notifications";
import type {
  BranchOwnerAssignment,
  CollectBranchOwnerAssignments,
} from "./branch-owner-seed/branch-owner-seed";
import { seedBranchOwners } from "./branch-owner-seed/branch-owner-seed";
import { relinkPullRequestBranchInTransaction } from "./pull-request-branch-relink";
import {
  type GitHubPullRequestHeadRead,
  needsGitHubHeadRefile,
  type PullRequestFiling,
  type PullRequestGitHubHead,
  pullRequestGitHubHead,
} from "./pull-request-github-head-filing";
import {
  acquirePullRequestProviderIdentityLockInTransaction,
  pullRequestProviderLockTxOptions,
} from "./pull-request-provider-lock";

type RefileInput = {
  collectAssigned?: CollectBranchOwnerAssignments;
  organizationId: string;
  pullRequestDetailId: string;
  head: PullRequestGitHubHead;
};

type FiledPullRequest = PullRequestFiling & {
  number: number;
  projectId: string | null;
  githubUpdatedAt: Date | null;
};

export async function refilePullRequestUnderGitHubHead(
  organizationId: string,
  pullRequestDetailId: string,
  read: GitHubPullRequestHeadRead
): Promise<boolean> {
  const assigned: BranchOwnerAssignment[] = [];
  const input: RefileInput = {
    collectAssigned: (rows) => assigned.push(...rows),
    organizationId,
    pullRequestDetailId,
    head: pullRequestGitHubHead(read),
  };
  try {
    const moved = await withDb.tx(
      (tx) => refileInTransaction(tx, input, true),
      pullRequestProviderLockTxOptions
    );
    dispatchInferredOwnershipNotifications(organizationId, assigned);
    return moved;
  } catch (error) {
    log.error("pull_request_github_head_refile_failed", {
      organizationId: input.organizationId,
      pullRequestDetailId: input.pullRequestDetailId,
      error: parseError(error),
    });
    return false;
  }
}

export function refilePullRequestUnderGitHubHeadInTransaction(
  tx: TransactionClient,
  input: RefileInput
): Promise<boolean> {
  return refileInTransaction(tx, input, false);
}

async function refileInTransaction(
  tx: TransactionClient,
  input: RefileInput,
  createWhenAbsent: boolean
): Promise<boolean> {
  const identity = await readFiledPullRequest(tx, input);
  if (
    !(
      identity?.repositoryFullName &&
      needsGitHubHeadRefile(identity, input.head)
    )
  ) {
    return false;
  }
  const repositoryFullName = normalizeRepoFullName(identity.repositoryFullName);
  await acquirePullRequestProviderIdentityLockInTransaction(tx, {
    organizationId: input.organizationId,
    repositoryFullName,
    number: identity.number,
  });
  const filed = await readFiledPullRequest(tx, input);
  if (
    !(filed && needsGitHubHeadRefile(filed, input.head)) ||
    storedRowIsNewer(filed, input.head)
  ) {
    return false;
  }
  const authorities = await resolveRepositoryAuthorityByNames(
    tx,
    input.organizationId,
    [repositoryFullName]
  );
  const target = await ensureBranchArtifactRow(tx, {
    organizationId: input.organizationId,
    projectId: filed.projectId,
    repositoryAuthority: authorities.get(repositoryFullName),
    repositoryFullName,
    branchName: input.head.branchName,
    createWhenAbsent,
  });
  if (target.status === BranchMaterializationStatus.NotMaterialized) {
    log.warn("pull_request_github_head_refile_not_materialized", {
      organizationId: input.organizationId,
      pullRequestDetailId: input.pullRequestDetailId,
      cause: target.cause,
    });
    return false;
  }
  const moved = await relinkPullRequestBranchInTransaction(tx, {
    organizationId: input.organizationId,
    pullRequestDetailId: input.pullRequestDetailId,
    branchArtifactId: target.artifactId,
    repositoryFullName,
    pullRequestNumber: identity.number,
  });
  if (moved) {
    await seedBranchOwners(
      tx,
      input.organizationId,
      [target.artifactId],
      input.collectAssigned
    );
  }
  return moved;
}

function storedRowIsNewer(
  filed: FiledPullRequest,
  head: PullRequestGitHubHead
): boolean {
  if (filed.githubUpdatedAt === null) {
    return false;
  }
  return (
    head.updatedAt === null ||
    filed.githubUpdatedAt.getTime() > head.updatedAt.getTime()
  );
}

async function readFiledPullRequest(
  db: Pick<TransactionClient, "pullRequestDetail">,
  input: RefileInput
): Promise<FiledPullRequest | null> {
  const row = await db.pullRequestDetail.findFirst({
    where: {
      id: input.pullRequestDetailId,
      organizationId: input.organizationId,
    },
    select: {
      number: true,
      repositoryFullName: true,
      githubUpdatedAt: true,
      repository: { select: { fullName: true } },
      branchArtifact: {
        select: {
          projectId: true,
          branch: { select: { branchName: true, repositoryFullName: true } },
        },
      },
    },
  });
  if (!row) {
    return null;
  }
  return {
    number: row.number,
    repositoryFullName:
      row.repositoryFullName ?? row.repository?.fullName ?? null,
    branch: row.branchArtifact.branch,
    projectId: row.branchArtifact.projectId,
    githubUpdatedAt: row.githubUpdatedAt,
  };
}
