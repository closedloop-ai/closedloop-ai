import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { GitHubReadModelPullRequest } from "@repo/api/src/types/github-read-model";
import type { TransactionClient } from "@repo/database";
import { repoLessProjectionRowWhere } from "@/app/branches/github-projection-writer";
import type {
  LifecycleBranch,
  LifecyclePullRequest,
} from "./backfill-lifecycle-projection-diff";
import type { pullRequestProjectionWouldChange } from "./backfill-projection-diff-counter";
import { collectHeadBranches } from "./backfill-projection-helpers";
import {
  type TrackedRepositorySelector,
  trackedRepositorySelector,
} from "./tracked-repository-selector";

export type BackfillProjectionReadScope = {
  organizationId: string;
  repository: {
    id: string | null;

    fullName: string;
  };
};

export function backfillRepositorySelector(
  repository: BackfillProjectionReadScope["repository"]
): TrackedRepositorySelector {
  return trackedRepositorySelector({
    repositoryId: repository.id,
    repositoryFullName: repository.fullName,
  });
}

export type BackfillBranch = NonNullable<
  Awaited<ReturnType<typeof findBackfillBranch>>
>;

const BACKFILL_BRANCH_CANONICAL_ORDER = { artifactId: "asc" } as const;

const backfillBranchSelect = {
  artifactId: true,
  branchName: true,
  baseBranch: true,
  baseBranchSource: true,
  checksStatus: true,
  currentPullRequestDetailId: true,
  headSha: true,
  lastActivityAt: true,
} as const satisfies SelectCovering<LifecycleBranch>;

export function findBackfillBranch(
  db: TransactionClient,
  scope: BackfillProjectionReadScope,
  branchName: string
) {
  return db.branchDetail.findFirst({
    where: { ...backfillBranchScopeWhere(scope), branchName },
    orderBy: BACKFILL_BRANCH_CANONICAL_ORDER,
    select: backfillBranchSelect,
  });
}

export async function loadBackfillBranchesByName(
  db: TransactionClient,
  scope: BackfillProjectionReadScope,
  pullRequests: readonly GitHubReadModelPullRequest[]
): Promise<Map<string, BackfillBranch>> {
  const branchNames = collectHeadBranches(pullRequests);
  if (branchNames.length === 0) {
    return new Map();
  }

  const branches = await db.branchDetail.findMany({
    where: {
      ...backfillBranchScopeWhere(scope),
      branchName: { in: branchNames },
    },
    orderBy: BACKFILL_BRANCH_CANONICAL_ORDER,
    select: backfillBranchSelect,
  });
  const branchesByName = new Map<string, BackfillBranch>();
  for (const branch of branches) {
    if (!branchesByName.has(branch.branchName)) {
      branchesByName.set(branch.branchName, branch);
    }
  }
  return branchesByName;
}

export type ExistingPullRequestTarget = { number: number; githubId: string };

export const backfillPullRequestSelect = {
  id: true,
  number: true,
  repositoryId: true,
  branchArtifactId: true,
  githubId: true,
  title: true,
  htmlUrl: true,
  prState: true,
  isDraft: true,
  reviewDecision: true,
  additions: true,
  deletions: true,
  changedFiles: true,
  githubCreatedAt: true,
  closedAt: true,
  mergedAt: true,
  mergeCommitSha: true,
} as const satisfies SelectCovering<LifecyclePullRequest> &
  SelectCovering<Parameters<typeof pullRequestProjectionWouldChange>[0]>;

export type ExistingPullRequestDetail = NonNullable<
  Awaited<ReturnType<typeof findExistingPullRequestDetail>>
>;

/**
 * The identity row for one incoming PR, on the WRITE path.
 *
 * The App lane tries its `(repositoryId, number)` unique first, then the
 * un-adopted repo-less row (see `unadoptedPullRequestWhere`). The
 * repo-less lane has no such unique that Prisma can express — its partial index
 * is raw-migration-only — so it borrows the shared writer's OWN predicate
 * rather than approximating it. That sharing is the point (#6038 review): this
 * lookup decides whether the PR is skipped, and the shared writer then
 * re-resolves independently, so any drift between the two makes the skip a lie
 * — a row found here and missed there reaches a create path that refuses a null
 * `repositoryId` and throws, taking the whole repository's sweep with it.
 */
export async function findExistingPullRequestDetail(
  db: TransactionClient,
  scope: BackfillProjectionReadScope,
  target: ExistingPullRequestTarget
) {
  const repositoryId = scope.repository.id;
  if (repositoryId) {
    const adopted = await db.pullRequestDetail.findUnique({
      where: { repositoryId_number: { repositoryId, number: target.number } },
      select: backfillPullRequestSelect,
    });
    if (adopted) {
      return adopted;
    }
    return db.pullRequestDetail.findFirst({
      where: {
        organizationId: scope.organizationId,
        number: target.number,
        ...unadoptedPullRequestWhere(scope),
      },
      orderBy: { id: "asc" },
      select: backfillPullRequestSelect,
    });
  }
  return db.pullRequestDetail.findFirst({
    where: repoLessProjectionRowWhere({
      organizationId: scope.organizationId,
      repositoryFullName: normalizeRepoFullName(scope.repository.fullName),
      number: target.number,
      githubId: target.githubId,
    }),
    orderBy: { id: "asc" },
    select: backfillPullRequestSelect,
  });
}

export type BackfillProjectionReads = {
  resolve(pullRequest: GitHubReadModelPullRequest): Promise<{
    branch: BackfillBranch | null;
    existing: ExistingPullRequestDetail | null;
  }>;

  markWritten(written: {
    pullRequest: GitHubReadModelPullRequest;
    branch: BackfillBranch;
    existing: ExistingPullRequestDetail | null;
  }): void;
};

export async function openBackfillProjectionReads(
  tx: TransactionClient,
  scope: BackfillProjectionReadScope,
  pullRequests: readonly GitHubReadModelPullRequest[]
): Promise<BackfillProjectionReads> {
  const branchesByName = await loadBackfillBranchesByName(
    tx,
    scope,
    pullRequests
  );
  const writtenHeadBranches = new Set<string>();
  const writtenBranchArtifactIds = new Set<string>();

  return {
    async resolve(pullRequest) {
      const cached = branchesByName.get(pullRequest.headBranch);
      const reread =
        pullRequest.headBranch.length === 0 ||
        writtenHeadBranches.has(pullRequest.headBranch) ||
        (cached === undefined
          ? writtenBranchArtifactIds.size > 0
          : writtenBranchArtifactIds.has(cached.artifactId));
      const branch = reread
        ? await findBackfillBranch(tx, scope, pullRequest.headBranch)
        : (cached ?? null);

      if (!branch) {
        return { branch: null, existing: null };
      }
      return {
        branch,
        existing: await findExistingPullRequestDetail(tx, scope, {
          number: pullRequest.number,
          githubId: pullRequest.githubId,
        }),
      };
    },
    markWritten({ pullRequest, branch, existing }) {
      writtenHeadBranches.add(pullRequest.headBranch);
      writtenBranchArtifactIds.add(branch.artifactId);

      if (existing?.branchArtifactId) {
        writtenBranchArtifactIds.add(existing.branchArtifactId);
      }
    },
  };
}

/**
 * The existing PR rows an App-lane repository's backfill treats as its own,
 * for the dry run's batched read: the adopted rows plus the un-adopted
 * repo-less ones `findExistingPullRequestDetail` falls back to. Built from the
 * same arm so the preview compares the row the approved write will adopt
 * (ISS-14848); the repo-less lane keeps `backfillRepositorySelector`, which is
 * already the write path's predicate there.
 */
export function backfillExistingPullRequestWhere(
  scope: BackfillProjectionReadScope
) {
  if (!scope.repository.id) {
    return backfillRepositorySelector(scope.repository);
  }
  return {
    OR: [
      { repositoryId: scope.repository.id },
      {
        organizationId: scope.organizationId,
        ...unadoptedPullRequestWhere(scope),
      },
    ],
  };
}

/**
 * A desktop-written row no installation has adopted yet. The approved write's
 * `reconcilePullRequestProviderIdentityInTransaction` adopts it into the
 * App-lane repository, so a lookup that skipped it would count that PR's
 * unchanged comments and reviews as new.
 */
function unadoptedPullRequestWhere(scope: BackfillProjectionReadScope) {
  return {
    repositoryId: null,
    repositoryFullName: normalizeRepoFullName(scope.repository.fullName),
  };
}

function backfillBranchScopeWhere(scope: BackfillProjectionReadScope) {
  return {
    ...backfillRepositorySelector(scope.repository),
    artifact: { organizationId: scope.organizationId },
  };
}

type SelectCovering<TRequired> = Record<keyof TRequired, true> &
  Record<string, true>;
