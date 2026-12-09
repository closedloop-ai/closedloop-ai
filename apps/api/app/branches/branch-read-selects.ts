import { LinkType } from "@repo/api/src/types/artifact";
import { ReviewDecision } from "@repo/api/src/types/branch-checks";
import { ArtifactType, type Prisma } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";
import {
  BRANCH_REVIEWED_PARTICIPANTS_LIMIT,
  branchPullRequestDetailOrderBy,
  branchPullRequestSummarySelect,
} from "./branch-pull-request-summary-select";
import { branchStoredListValuesSelect } from "./branch-read-service/stored-list-values";
import { branchStoredChecksDetailSelect } from "./branch-stored-checks-select";
import {
  branchTagArtifactsSelect,
  branchTagArtifactsSelectForOrganization,
} from "./branch-tag-projection";

const branchAssigneeSelect = {
  select: { ...basicUserSelect.select, organizationId: true },
} as const;

const branchPullRequestDetailSelect = {
  ...branchPullRequestSummarySelect,
  body: true,
  headRefOid: true,
  mergeCommitSha: true,
  lastRefreshAttemptAt: true,

  baseRefName: true,
} satisfies Prisma.PullRequestDetailSelect;

const branchPullRequestReviewSelect = {
  githubReviewId: true,
  authorLogin: true,
  authorAvatarUrl: true,
  state: true,
  htmlUrl: true,
  submittedAt: true,
} satisfies Prisma.GitHubPRReviewSelect;

const branchPullRequestDetailWithReviewsSelect = {
  ...branchPullRequestDetailSelect,
  reviews: {
    where: { state: { not: ReviewDecision.Dismissed } },
    orderBy: [{ submittedAt: "desc" }, { authorLogin: "asc" }, { id: "asc" }],
    select: branchPullRequestReviewSelect,
    take: BRANCH_REVIEWED_PARTICIPANTS_LIMIT + 1,
  },
} satisfies Prisma.PullRequestDetailSelect;

const branchArtifactSelect = {
  id: true,

  organizationId: true,
  name: true,
  status: true,
  priority: true,
  externalUrl: true,
  createdAt: true,
  projectId: true,

  project: { select: { name: true } },
  assigneeId: true,
  assignee: branchAssigneeSelect,
  _count: { select: { pullRequestDetails: true } },
  tagArtifacts: branchTagArtifactsSelect,
  pullRequestDetails: {
    orderBy: branchPullRequestDetailOrderBy,
    select: branchPullRequestSummarySelect,
  },
  branch: {
    select: {
      artifactId: true,
      repositoryId: true,

      repositoryFullName: true,
      branchName: true,
      baseBranch: true,

      deletedAt: true,
      headSha: true,
      headShaSource: true,
      headShaObservedAt: true,

      fileCacheHeadSha: true,
      fileCacheCapped: true,

      firstPushedAt: true,
      pushSource: true,
      fileCacheStatus: true,
      fileCacheFileCount: true,
      syncStatus: true,
      lastSyncStartedAt: true,
      lastSyncCompletedAt: true,
      lastSyncErrorCode: true,
      checksStatus: true,
      checksDetailTotalCount: true,

      checksDetailHeadSha: true,
      repository: {
        select: {
          id: true,
          fullName: true,
          githubRepoId: true,
          name: true,
          owner: true,
          removedAt: true,
          installation: {
            select: {
              organizationId: true,
              installationId: true,
              status: true,
            },
          },
        },
      },
      currentPullRequestDetail: {
        select: branchPullRequestSummarySelect,
      },
    },
  },
} satisfies Prisma.ArtifactSelect;

const branchDetailArtifactSelect = {
  ...branchArtifactSelect,

  slug: true,
  updatedAt: true,
  dueDate: true,
  createdBy: basicUserSelect,
  branch: {
    select: {
      ...branchArtifactSelect.branch.select,

      ...branchStoredChecksDetailSelect,
    },
  },
  targetLinks: {
    where: {
      linkType: LinkType.Produces,
      source: { type: ArtifactType.DOCUMENT },
    },
    orderBy: [{ createdAt: "asc" }, { sourceId: "asc" }],
    select: {
      id: true,
      createdAt: true,
      source: {
        select: {
          id: true,
          type: true,
          subtype: true,
          name: true,
          slug: true,
          externalUrl: true,
        },
      },
    },
  },
} satisfies Prisma.ArtifactSelect;

export function branchArtifactSelectForOrganization(organizationId: string) {
  return {
    ...branchArtifactSelect,
    branch: {
      select: {
        ...branchArtifactSelect.branch.select,
        ...branchStoredListValuesSelect,
      },
    },
    tagArtifacts: branchTagArtifactsSelectForOrganization(organizationId),
  } satisfies Prisma.ArtifactSelect;
}

export function branchDetailArtifactSelectForOrganization(
  organizationId: string
) {
  return {
    ...branchDetailArtifactSelect,
    tagArtifacts: branchTagArtifactsSelectForOrganization(organizationId),
    targetLinks: {
      ...branchDetailArtifactSelect.targetLinks,
      where: {
        ...branchDetailArtifactSelect.targetLinks.where,
        organizationId,
        source: { organizationId, type: ArtifactType.DOCUMENT },
      },
    },
  } satisfies Prisma.ArtifactSelect;
}

export type SelectedBranchArtifact = Prisma.ArtifactGetPayload<{
  select: typeof branchArtifactSelect;
}>;

export type SelectedBranchDetailArtifact = Prisma.ArtifactGetPayload<{
  select: typeof branchDetailArtifactSelect;
}>;

export type SelectedBranchPullRequestDetail =
  Prisma.PullRequestDetailGetPayload<{
    select: typeof branchPullRequestDetailWithReviewsSelect;
  }>;

export const selectedBranchPullRequestDetailSelect =
  branchPullRequestDetailWithReviewsSelect;
