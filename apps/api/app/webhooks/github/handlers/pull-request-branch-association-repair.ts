import { gitHubConfirmedHeadBranch } from "@repo/api/src/types/pull-request-github-head";
import type { TransactionClient } from "@repo/database";
import type { CollectBranchOwnerAssignments } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { refilePullRequestUnderGitHubHeadInTransaction } from "@/app/branches/pull-request-github-head-refile";
import { acquirePullRequestProviderIdentityLockInTransaction } from "@/app/branches/pull-request-provider-lock";
import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";

export async function repairPullRequestBranchAssociationInTransaction(
  tx: TransactionClient,
  input: {
    collectAssigned?: CollectBranchOwnerAssignments;
    organizationId: string | null;
    repositoryId: string;
    repositoryFullName: string;
    headBranch: string;
    headRepositoryFullName: string | null;
    pullRequestNumber: number;
    pullRequestDetailId: string;
    currentBranchArtifactId: string | null;
    incomingUpdatedAt: Date;
  }
): Promise<boolean> {
  if (!(input.organizationId && input.currentBranchArtifactId)) {
    return false;
  }
  if (!isWithinTrustedFutureBoundary(input.incomingUpdatedAt, new Date())) {
    throw new Error("pull request relink timestamp is not trustworthy");
  }
  const confirmedHead = gitHubConfirmedHeadBranch({
    headBranch: input.headBranch,
    headRepositoryFullName: input.headRepositoryFullName,
    repositoryFullName: input.repositoryFullName,
  });
  if (confirmedHead === undefined) {
    return false;
  }
  await acquirePullRequestProviderIdentityLockInTransaction(tx, {
    organizationId: input.organizationId,
    repositoryFullName: input.repositoryFullName,
    number: input.pullRequestNumber,
  });
  const currentPullRequest = await tx.pullRequestDetail.findFirst({
    where: {
      id: input.pullRequestDetailId,
      organizationId: input.organizationId,
    },
    select: { branchArtifactId: true, githubUpdatedAt: true },
  });
  if (!currentPullRequest) {
    return false;
  }
  if (
    currentPullRequest.githubUpdatedAt &&
    input.incomingUpdatedAt.getTime() <
      currentPullRequest.githubUpdatedAt.getTime()
  ) {
    return false;
  }
  const authoritativeBranch = await tx.branchDetail.findFirst({
    where: {
      organizationId: input.organizationId,
      repositoryId: input.repositoryId,
      branchName: input.headBranch,
    },
    select: {
      artifactId: true,
    },
  });
  if (!authoritativeBranch) {
    return refilePullRequestUnderGitHubHeadInTransaction(tx, {
      collectAssigned: input.collectAssigned,
      organizationId: input.organizationId,
      pullRequestDetailId: input.pullRequestDetailId,
      head: {
        branchName: input.headBranch,
        repositoryFullName: input.headRepositoryFullName,
        updatedAt: input.incomingUpdatedAt,
      },
    });
  }
  if (authoritativeBranch.artifactId === currentPullRequest.branchArtifactId) {
    return false;
  }
  await relinkPullRequestBranchInTransaction(tx, {
    organizationId: input.organizationId,
    pullRequestDetailId: input.pullRequestDetailId,
    branchArtifactId: authoritativeBranch.artifactId,
    repositoryFullName: input.repositoryFullName,
    pullRequestNumber: input.pullRequestNumber,
  });
  return true;
}
