import type { TransactionClient } from "@repo/database";
import {
  type CollectBranchOwnerAssignments,
  seedBranchOwners,
} from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { needsGitHubHeadRefile } from "@/app/branches/pull-request-github-head-filing";

export async function seedPullRequestBranchOwner(
  tx: TransactionClient,
  repository: { id: string; fullName: string },
  pullRequest: {
    number: number;
    head: { ref: string; repo: { full_name: string } | null };
  },
  collectAssigned?: CollectBranchOwnerAssignments
): Promise<void> {
  const filed = await tx.pullRequestDetail.findUnique({
    where: {
      repositoryId_number: {
        repositoryId: repository.id,
        number: pullRequest.number,
      },
    },
    select: {
      branchArtifactId: true,
      branchArtifact: {
        select: {
          organizationId: true,
          branch: { select: { branchName: true, repositoryFullName: true } },
        },
      },
    },
  });
  if (!(filed?.branchArtifactId && filed.branchArtifact)) {
    return;
  }
  const misfiled = needsGitHubHeadRefile(
    {
      repositoryFullName: repository.fullName,
      branch: filed.branchArtifact.branch,
    },
    {
      branchName: pullRequest.head.ref,
      repositoryFullName: pullRequest.head.repo?.full_name,
      updatedAt: null,
    }
  );
  if (!misfiled) {
    await seedBranchOwners(
      tx,
      filed.branchArtifact.organizationId,
      [filed.branchArtifactId],
      collectAssigned
    );
  }
}
