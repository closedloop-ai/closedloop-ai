import type { PrismaClient } from "@repo/database";

export type MergeCommitPullRequest = {
  repositoryFullName: string | null;
  mergeCommitSha: string | null;
  branchArtifactId: string;
};

export async function readPullRequestsByMergeCommit(
  db: Pick<PrismaClient, "pullRequestDetail">,
  organizationId: string,
  shas: readonly string[]
): Promise<MergeCommitPullRequest[]> {
  if (shas.length === 0) {
    return [];
  }
  return await db.pullRequestDetail.findMany({
    where: { organizationId, mergeCommitSha: { in: [...shas] } },
    select: {
      repositoryFullName: true,
      mergeCommitSha: true,
      branchArtifactId: true,
    },
  });
}
