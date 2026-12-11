import type { Prisma } from "@repo/database";
import type { CanonicalCloudBranchActivityAtom } from "./branch-activity-canonical-read";
import type { BranchFileChangeTotals } from "./branch-read-service/file-change-totals-read";

const branchAnalyticsPullRequestDetailSelect = {
  id: true,
  branchArtifactId: true,
  repositoryId: true,
  repositoryFullName: true,
  number: true,
  title: true,
  htmlUrl: true,
  prState: true,
  isDraft: true,
  reviewDecision: true,
  githubCreatedAt: true,
  closedAt: true,
  mergedAt: true,
  lastVerifiedAt: true,
  githubId: true,
  additions: true,
  deletions: true,
  changedFiles: true,
  headRefOid: true,
  headRefName: true,
  headRepositoryFullName: true,
  repository: { select: { fullName: true, githubRepoId: true } },
} satisfies Prisma.PullRequestDetailSelect;

export const branchAnalyticsSelect = {
  id: true,
  status: true,
  projectId: true,
  _count: { select: { pullRequestDetails: true } },
  pullRequestDetails: {
    orderBy: [
      { repositoryFullName: "asc" },
      { repositoryId: "asc" },
      { number: "asc" },
      { id: "asc" },
    ],
    select: branchAnalyticsPullRequestDetailSelect,
  },
  branch: {
    select: {
      deletedAt: true,
      repositoryId: true,
      repositoryFullName: true,
      repository: { select: { fullName: true, githubRepoId: true } },
      firstPushedAt: true,
      lastActivityAt: true,
      pushSource: true,
      headSha: true,
      headShaSource: true,
      headShaObservedAt: true,
      branchName: true,
      fileCacheStatus: true,
      fileCacheHeadSha: true,
      fileCacheCapped: true,
      fileCacheFileCount: true,
    },
  },
} satisfies Prisma.ArtifactSelect;

export type SelectedBranchAnalyticsArtifact = Prisma.ArtifactGetPayload<{
  select: typeof branchAnalyticsSelect;
}>;

export type BranchAnalyticsArtifactRowWithBranch =
  SelectedBranchAnalyticsArtifact & {
    branch: NonNullable<SelectedBranchAnalyticsArtifact["branch"]>;
  };

export type BranchAnalyticsArtifactRow =
  BranchAnalyticsArtifactRowWithBranch & {
    branch: BranchAnalyticsArtifactRowWithBranch["branch"] & {
      activityAtoms: CanonicalCloudBranchActivityAtom[];
      fileChangeTotals: BranchFileChangeTotals;
    };
  };

export function hasBranchAnalyticsRow(
  row: SelectedBranchAnalyticsArtifact | null
): row is BranchAnalyticsArtifactRowWithBranch {
  return Boolean(row?.branch);
}
