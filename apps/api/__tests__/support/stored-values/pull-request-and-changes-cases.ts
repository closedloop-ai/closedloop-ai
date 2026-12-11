import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { setArtifactStatus } from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import {
  HEAD_SHA,
  MOVED_HEAD_SHA,
  type PullRequestAndChangesRow,
  persistFileCache,
  setHeadSha,
  storedRow,
  TWO_FILES,
} from "./pull-request-and-changes.test-fixtures";
import type { OrganizationTracker } from "./repository-authority.test-fixtures";
import {
  createPublicationBranch,
  createPullRequest,
  type PublicationWorld,
  seedPublicationWorld,
} from "./verified-publication.test-fixtures";

const MERGED_EARLY = new Date("2026-11-02T09:00:00.000Z");
const MERGED_LATE = new Date("2026-11-03T09:00:00.000Z");
const OTHER_REPOSITORY = "iss13964/elsewhere";
const DUPLICATED_NUMBER = 13_965;

export type PullRequestAndChangesCase = {
  name: string;
  branchId: string;
  row: PullRequestAndChangesRow;
};

export async function seedPullRequestAndChangesCases(
  organizations: OrganizationTracker
): Promise<{ organizationId: string; cases: PullRequestAndChangesCase[] }> {
  const world = await seedPublicationWorld(organizations);
  const cases: PullRequestAndChangesCase[] = [];
  const add = async (
    name: string,
    seed: (branchId: string) => Promise<PullRequestAndChangesRow>
  ) => {
    const branch = await createPublicationBranch(world);
    cases.push({ name, branchId: branch.id, row: await seed(branch.id) });
  };

  await add("no pull request and no file cache", async () => storedRow());
  await add("one open PR and a current cache", async (branchId) => {
    const pullRequestId = await createPullRequest(world, branchId, {
      facts: { additions: 90, deletions: 9, changedFiles: 5 },
    });
    await cacheAtHead(world, branchId);
    return storedRow({
      pullRequestId,
      associated: 1,
      observed: true,
      loc: [10, 1, 2],
      cache: [10, 1],
      rawTotal: 11,
    });
  });
  await add("a draft PR", async (branchId) =>
    storedRow({
      pullRequestId: await createPullRequest(world, branchId, {
        facts: { isDraft: true },
      }),
      associated: 1,
      observed: true,
      status: BranchStatus.Draft,
    })
  );
  await add("several PRs on one Branch", async (branchId) => {
    await createPullRequest(world, branchId, {
      facts: merged(MERGED_EARLY, [5, 5, 1]),
    });
    const pullRequestId = await createPullRequest(world, branchId, {
      facts: merged(MERGED_LATE, [7, 3, 4]),
    });
    return storedRow({
      pullRequestId,
      associated: 2,
      observed: true,
      status: BranchStatus.Merged,
      loc: [7, 3, 4],
    });
  });
  await add("conflicting duplicate snapshots", async (branchId) => {
    await createPullRequest(world, branchId, {
      number: DUPLICATED_NUMBER,
      repositoryId: world.repositoryId,
    });
    await createPullRequest(world, branchId, {
      number: DUPLICATED_NUMBER,
      facts: { prState: GitHubPRState.Closed, closedAt: MERGED_EARLY },
    });
    return storedRow();
  });
  await add("two active PRs", async (branchId) => {
    await createPullRequest(world, branchId);
    await createPullRequest(world, branchId);
    return storedRow({ associated: 2 });
  });
  await add("an ownership mismatch", async (branchId) => {
    await createPullRequest(world, branchId, {
      facts: { repositoryFullName: OTHER_REPOSITORY },
    });
    return storedRow({ associated: 1 });
  });
  await add("an unobserved stub on a merged Branch", async (branchId) => {
    const pullRequestId = await createPullRequest(world, branchId, {
      facts: { title: null },
    });
    await setArtifactStatus(branchId, GitHubPRState.Merged);
    return storedRow({
      pullRequestId,
      associated: 1,
      status: BranchStatus.Merged,
    });
  });
  await add("a stale cache after a head move", async (branchId) => {
    const pullRequestId = await createPullRequest(world, branchId, {
      facts: { additions: 9, deletions: 8, changedFiles: 7 },
    });
    await cacheAtHead(world, branchId);
    await setHeadSha(branchId, MOVED_HEAD_SHA);
    return storedRow({
      pullRequestId,
      associated: 1,
      observed: true,
      loc: [9, 8, 7],
      rawTotal: 11,
    });
  });
  await add("a capped cache", async (branchId) => {
    await setHeadSha(branchId, HEAD_SHA);
    await persistFileCache(world, branchId, HEAD_SHA, TWO_FILES, true);
    return storedRow({ rawTotal: 11 });
  });
  await add("an incompletely enriched cache and no PR", async (branchId) => {
    await cacheWithAnUnenrichedFile(world, branchId);
    return storedRow({ loc: [null, 1, 2], cache: [null, 1], rawTotal: 5 });
  });
  await add("an incompletely enriched cache and a PR", async (branchId) => {
    const pullRequestId = await createPullRequest(world, branchId, {
      facts: { additions: 30, deletions: 3 },
    });
    await cacheWithAnUnenrichedFile(world, branchId);
    return storedRow({
      pullRequestId,
      associated: 1,
      observed: true,
      loc: [30, 3, 2],
      cache: [null, 1],
      rawTotal: 5,
    });
  });
  return { organizationId: world.organizationId, cases };
}

function merged(
  mergedAt: Date,
  [additions, deletions, changedFiles]: readonly [number, number, number]
) {
  return {
    prState: GitHubPRState.Merged,
    mergedAt,
    additions,
    deletions,
    changedFiles,
  };
}

async function cacheAtHead(
  world: PublicationWorld,
  branchId: string
): Promise<void> {
  await setHeadSha(branchId, HEAD_SHA);
  await persistFileCache(world, branchId, HEAD_SHA, TWO_FILES);
}

async function cacheWithAnUnenrichedFile(
  world: PublicationWorld,
  branchId: string
): Promise<void> {
  await cacheAtHead(world, branchId);
  await withDb((db) =>
    db.branchFileChange.updateMany({
      where: { branchArtifactId: branchId, additions: 6 },
      data: { additions: null },
    })
  );
}
