import type { TransactionClient } from "@repo/database";
import { isProviderAuthoritativePullRequest } from "./pull-request-provider-authority";

export type PromoteBranchCurrentPullRequestOptions = {
  onlyWhenCurrentMissingOrStub?: boolean;
};

export async function promoteBranchCurrentPullRequest(
  db: TransactionClient,
  input: {
    organizationId: string;
    branchArtifactId: string;
    pullRequestDetailId: string;
  },
  options: PromoteBranchCurrentPullRequestOptions = {}
): Promise<boolean> {
  const branch = await db.branchDetail.findUnique({
    where: {
      organizationId_artifactId: {
        organizationId: input.organizationId,
        artifactId: input.branchArtifactId,
      },
    },
    select: { currentPullRequestDetailId: true },
  });
  if (!branch) {
    throw new Error("branch detail missing for pull request promotion");
  }
  const currentId = branch.currentPullRequestDetailId ?? null;
  if (currentId && currentId !== input.pullRequestDetailId) {
    const current = await db.pullRequestDetail.findFirst({
      where: { id: currentId, organizationId: input.organizationId },
      select: {
        fetchMechanism: true,
        githubId: true,
        additions: true,
        deletions: true,
        changedFiles: true,
      },
    });
    if (isProviderAuthoritativePullRequest(current)) {
      return false;
    }
    if (
      options.onlyWhenCurrentMissingOrStub &&
      current &&
      !isEmptyPullRequestStub(current)
    ) {
      return false;
    }
  }

  const pointed = await db.branchDetail.updateMany({
    where: {
      artifactId: input.branchArtifactId,
      organizationId: input.organizationId,
      currentPullRequestDetailId: currentId,
    },
    data: { currentPullRequestDetailId: input.pullRequestDetailId },
  });
  if (pointed.count !== 1) {
    return false;
  }

  const promoted = await db.pullRequestDetail.updateMany({
    where: {
      id: input.pullRequestDetailId,
      organizationId: input.organizationId,
      branchArtifactId: input.branchArtifactId,
    },
    data: { isCurrent: true },
  });
  if (promoted.count !== 1) {
    throw new Error(PULL_REQUEST_CURRENT_OWNER_CHANGED_MESSAGE);
  }

  await db.pullRequestDetail.updateMany({
    where: {
      organizationId: input.organizationId,
      branchArtifactId: input.branchArtifactId,
      isCurrent: true,
      id: { not: input.pullRequestDetailId },
    },
    data: { isCurrent: false },
  });
  return true;
}

export function isEmptyPullRequestStub(current: {
  fetchMechanism: string | null;
  githubId: string | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
}): boolean {
  return (
    current.fetchMechanism === null &&
    current.githubId === null &&
    current.additions === null &&
    current.deletions === null &&
    current.changedFiles === null
  );
}

export const PULL_REQUEST_CURRENT_OWNER_CHANGED_MESSAGE =
  "pull request current owner changed";

export function isPullRequestCurrentOwnerChangedError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message === PULL_REQUEST_CURRENT_OWNER_CHANGED_MESSAGE
  );
}
