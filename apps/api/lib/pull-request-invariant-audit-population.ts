import { ArtifactType } from "@repo/api/src/types/artifact";
import { GitHubPRState, type Prisma } from "@repo/database";

export function unbranchedPullRequestWhere(): Prisma.PullRequestDetailWhereInput {
  return {
    branchArtifact: { is: { type: { not: ArtifactType.Branch } } },
  };
}

export function linesFilesContradictionWhere(): Prisma.PullRequestDetailWhereInput {
  return {
    additions: { gt: 0 },
    changedFiles: 0,
  };
}

export function unenrichedPullRequestWhere(): Prisma.PullRequestDetailWhereInput {
  return {
    additions: null,
    deletions: null,
    changedFiles: null,
  };
}

export function unverifiedOpenPullRequestWhere(): Prisma.PullRequestDetailWhereInput {
  return {
    prState: GitHubPRState.OPEN,
    githubUpdatedAt: null,
  };
}
