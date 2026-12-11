import type { Prisma } from "@repo/database";

export const BRANCH_REVIEWED_PARTICIPANTS_LIMIT = 100;

export const branchPullRequestDetailOrderBy = [
  { repositoryFullName: "asc" },
  { repositoryId: "asc" },
  { number: "asc" },
  { id: "asc" },
] satisfies Prisma.PullRequestDetailOrderByWithRelationInput[];

export const branchPullRequestSummarySelect = {
  id: true,
  branchArtifactId: true,
  repositoryId: true,
  repositoryFullName: true,
  isCurrent: true,
  fetchMechanism: true,
  githubId: true,
  number: true,
  title: true,
  htmlUrl: true,
  prState: true,
  isDraft: true,
  additions: true,
  deletions: true,
  changedFiles: true,
  reviewDecision: true,
  githubCreatedAt: true,
  closedAt: true,
  mergedAt: true,
  lastVerifiedAt: true,
  lastRefreshAttemptAt: true,
  headRefOid: true,
  headRefName: true,
  headRepositoryFullName: true,
  authorLogin: true,
  repository: {
    select: {
      fullName: true,
      githubRepoId: true,
    },
  },
} satisfies Prisma.PullRequestDetailSelect;
