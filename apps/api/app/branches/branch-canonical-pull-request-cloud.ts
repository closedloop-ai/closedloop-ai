import {
  ArtifactType,
  type GitHubPRState,
  type Prisma,
  type PrismaClient,
} from "@repo/database";
import {
  type CloudBranchProjectionInput,
  type CloudPullRequestProjectionInput,
  projectCloudBranchAssociatedPullRequests,
} from "./branch-associated-pull-request-projection";
import {
  type BranchCanonicalPullRequestDetail,
  type BranchCanonicalPullRequestResolution,
  branchOwnsPullRequestDetail,
  resolveBranchCanonicalPullRequestId,
} from "./branch-canonical-pull-request";
import {
  branchPullRequestDetailOrderBy,
  branchPullRequestSummarySelect,
} from "./branch-pull-request-summary-select";

export function resolveCloudBranchCanonicalDetail<
  Detail extends CloudPullRequestProjectionInput &
    BranchCanonicalPullRequestDetail,
>(
  row: CloudBranchProjectionInput<Detail> & {
    currentPullRequestDetailId: string | null;
  }
): {
  detail: Detail | null;
  resolution: BranchCanonicalPullRequestResolution;
} {
  const selection = projectCloudBranchAssociatedPullRequests(row);
  const resolution = resolveBranchCanonicalPullRequestId({
    currentPullRequestDetailId: row.currentPullRequestDetailId,
    pullRequestDetails: row.pullRequestDetails,
    ownedSetSelectedId: selection.selected?.source.id ?? null,
  });
  const detail =
    resolution.id === null
      ? null
      : (row.pullRequestDetails.find((item) => item.id === resolution.id) ??
        null);
  return { detail, resolution };
}

export const cloudBranchCanonicalPullRequestSelect = {
  id: true,
  branchArtifactId: true,
  repositoryId: true,
  repositoryFullName: true,
  repository: { select: { fullName: true, githubRepoId: true } },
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
  fetchMechanism: true,
  githubId: true,
  additions: true,
  deletions: true,
  changedFiles: true,
} satisfies Prisma.PullRequestDetailSelect;

export async function readAssociatedPullRequestAuthors(
  db: Pick<PrismaClient, "pullRequestDetail">,
  organizationId: string,
  branchIds: readonly string[],
  limit: number,
  cursorId?: string
) {
  return await db.pullRequestDetail.findMany({
    where: { organizationId, branchArtifactId: { in: [...branchIds] } },
    select: {
      id: true,
      branchArtifactId: true,
      authorProviderUserId: true,
      authorActorType: true,
      authorLogin: true,
    },
    orderBy: [{ branchArtifactId: "asc" }, { number: "asc" }, { id: "asc" }],
    take: limit,
    ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
  });
}

export async function readAssociatedPullRequestsForPushBackfill(
  db: Pick<PrismaClient, "pullRequestDetail">,
  organizationId: string,
  branchArtifactId: string,
  limit: number
) {
  return await db.pullRequestDetail.findMany({
    where: { organizationId, branchArtifactId },
    select: {
      number: true,
      repositoryFullName: true,
      headRefName: true,
      headRepositoryFullName: true,
      repository: { select: { fullName: true } },
    },
    orderBy: [{ number: "asc" }, { id: "asc" }],
    take: limit,
  });
}

export async function readCloudBranchCanonicalPullRequests(
  db: Pick<PrismaClient, "artifact">,
  organizationId: string,
  branchIds: readonly string[]
): Promise<Map<string, CloudBranchCanonicalPullRequest>> {
  if (branchIds.length === 0) {
    return new Map();
  }
  const branches = await db.artifact.findMany({
    where: {
      organizationId,
      id: { in: [...branchIds] },
      type: ArtifactType.BRANCH,
    },
    select: {
      id: true,
      pullRequestDetails: {
        where: { organizationId },
        select: cloudBranchCanonicalPullRequestSelect,
      },
      branch: {
        select: {
          currentPullRequestDetailId: true,
          repositoryId: true,
          repositoryFullName: true,
          repository: { select: { fullName: true, githubRepoId: true } },
        },
      },
    },
  });
  const canonical = new Map<string, CloudBranchCanonicalPullRequest>();
  for (const artifact of branches) {
    const branch = artifact.branch;
    if (!branch) {
      continue;
    }
    const { detail } = resolveCloudBranchCanonicalDetail({
      id: artifact.id,
      currentPullRequestDetailId: branch.currentPullRequestDetailId,
      branch,
      pullRequestDetails: artifact.pullRequestDetails.filter((candidate) =>
        branchOwnsPullRequestDetail(branch, candidate)
      ),
    });
    if (detail) {
      canonical.set(artifact.id, {
        number: detail.number,
        repositoryFullName:
          detail.repository?.fullName ?? detail.repositoryFullName ?? null,
        prState: detail.prState,
      });
    }
  }
  return canonical;
}

export async function readBranchPullRequestSummaries(
  db: Pick<PrismaClient, "pullRequestDetail">,
  organizationId: string,
  branchIds: readonly string[]
) {
  return await db.pullRequestDetail.findMany({
    where: { organizationId, branchArtifactId: { in: [...branchIds] } },
    orderBy: branchPullRequestDetailOrderBy,
    select: branchPullRequestSummarySelect,
  });
}

export type CloudBranchCanonicalPullRequest = {
  number: number;
  repositoryFullName: string | null;
  prState: GitHubPRState;
};
