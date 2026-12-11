import {
  GitHubCredentialKind,
  GitHubPRState,
} from "@repo/api/src/types/github";
import {
  GitHubBundledPullRequestsStopReason,
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
  GitHubProviderBudgetState,
  type GitHubReadModelPullRequest,
  GitHubReadModelSource,
} from "@repo/api/src/types/github-read-model";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { RepositoryDefaultSource } from "@repo/api/src/types/repository-default-identity";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { GitHubProviderResultStatus } from "@repo/github";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/github/pull-request-point-read", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/github/pull-request-point-read")
  >()),
  getRepositoryPullRequestsByNumberWithProviderResult: vi.fn(),
}));

import { getRepositoryPullRequestsByNumberWithProviderResult } from "@repo/github/pull-request-point-read";
import {
  IN_WINDOW_MERGED_AT,
  REPO_FULL_NAME,
  seedBranch,
  seedRepository,
  WINDOW_END,
  WINDOW_START,
} from "@/__tests__/integration/delivery-cross-surface-seed-helpers";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { reconcileTargetedSessionLinkedPullRequests } from "@/app/cron/reconcile-pull-requests/targeted-reconciler";
import { isMergedPrPopulationUnmeasured } from "@/app/insights/delivery-measurement";
import {
  fetchBranchesWithoutPrBuckets,
  readBranchListPopulationIds,
} from "@/app/insights/insights-branch-population";
import { censusMergedPrVerification } from "@/app/insights/merged-pr-queries";
import { insightsService } from "@/app/insights/service";
import { artifactScope } from "@/app/insights/service/scope";
import type { GitHubSyncClient } from "@/lib/github/github-sync-client-pool";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const organizations = createCommittedTestOrganizationTracker();
const NOW = new Date("2026-07-20T12:00:00.000Z");
const LANDED_PR_NUMBER = 101;
const LANDED_ADDITIONS = 613;
const LANDED_DELETIONS = 407;
const NO_PR_BUCKET_KEY = "no-pr";

const pointRead = vi.mocked(
  getRepositoryPullRequestsByNumberWithProviderResult
);

function providerPullRequest(number: number): GitHubReadModelPullRequest {
  return {
    githubId: `PR_node_${number}`,
    number,
    title: `PR ${number}`,
    htmlUrl: `https://github.com/${REPO_FULL_NAME}/pull/${number}`,
    headBranch: "landed",
    baseBranch: "main",
    headSha: "a".repeat(40),
    state: GitHubPRState.Merged,
    isDraft: false,
    additions: LANDED_ADDITIONS,
    deletions: LANDED_DELETIONS,
    changedFiles: 9,
    reviewDecision: null,
    checksStatus: null,
    statusCheckRollup: null,
    openedAt: "2026-07-14T11:00:00.000Z",
    closedAt: IN_WINDOW_MERGED_AT.toISOString(),
    mergedAt: IN_WINDOW_MERGED_AT.toISOString(),
    mergeCommitSha: "b".repeat(40),
    updatedAt: "2026-07-15T12:05:00.000Z",
    author: "octocat",
    source: GitHubReadModelSource.Provider,
  };
}

function providerSuccess(numbers: number[]) {
  return {
    status: GitHubProviderResultStatus.Success,
    value: {
      pullRequests: numbers.map(providerPullRequest),
      rateLimit: {
        cost: 1,
        remaining: 4999,
        resetAt: "2026-07-20T13:00:00.000Z",
        state: GitHubProviderBudgetState.Available,
      },
      pageInfo: { hasNextPage: false, endCursor: null },
      hasMore: false,
      truncated: false,
      nextCursor: null,
      fetchedPages: 1,
      stopReason: GitHubBundledPullRequestsStopReason.Complete,
      missingNumbers: [],
      attemptedNumbers: numbers,
      unattemptedNumbers: [],
    },
  };
}

function syncClient(credentialOwnerId: string): GitHubSyncClient {
  return {
    kind: GitHubCredentialKind.OauthUser,
    credentialOwnerId,
    actingAs: { githubUserId: "gh-user-1", login: "octocat" },
    rateLimitTier: null,
    octokit: {} as GitHubSyncClient["octokit"],
    recordRateLimit: vi.fn(),
    recordRepoAccess: vi.fn(),
  } as unknown as GitHubSyncClient;
}

function laneInput(
  organizationId: string,
  repositoryId: string,
  credentialOwnerId: string
) {
  return {
    organizationId,
    repositoryId,
    repositoryFullName: REPO_FULL_NAME,
    owner: "acme",
    repo: "delivery",
    client: syncClient(credentialOwnerId),
    provenance: {
      source: RepositoryDefaultSource.PullRequestGraphql,
      mechanism: GitHubFetchMechanism.Graphql,
      trigger: GitHubFetchTrigger.Backfill,
      credentialType: GitHubFetchCredentialType.UserOAuth,
      credentialOwnerId,
      observationKey: `${repositoryId}:${credentialOwnerId}`,
      observedAt: NOW.toISOString(),
    },
    now: NOW,
  };
}

function scopeContext(organizationId: string, userId: string) {
  return { organizationId, userId, scope: InsightsScope.Org };
}

async function readDeliveryKpis(
  organizationId: string,
  userId: string
): Promise<Map<string, number | null>> {
  const response = await insightsService.getDelivery(
    scopeContext(organizationId, userId),
    InsightsPeriod.Month,
    WINDOW_END
  );
  return new Map(response.kpis.map((stat) => [stat.key, stat.value]));
}

function readPullRequest(organizationId: string, number: number) {
  return withDb((db) =>
    db.pullRequestDetail.findFirst({
      where: { organizationId, number },
      select: {
        id: true,
        branchArtifactId: true,
        additions: true,
        deletions: true,
        lastVerifiedAt: true,
        prState: true,
      },
    })
  );
}

function readBranchPointer(organizationId: string, artifactId: string) {
  return withDb((db) =>
    db.branchDetail.findUnique({
      where: { organizationId_artifactId: { organizationId, artifactId } },
      select: { currentPullRequestDetailId: true },
    })
  );
}

function makeLocalOnly(organizationId: string, artifactId: string) {
  return withDb((db) =>
    db.branchDetail.update({
      where: { organizationId_artifactId: { organizationId, artifactId } },
      data: { firstPushedAt: null, pushSource: null },
      select: { artifactId: true },
    })
  );
}

afterEach(async () => {
  vi.clearAllMocks();
  await organizations.cleanup();
});

describeIfDb("targeted delivery lane, end to end (ISS-8226)", () => {
  it("enumerates a session-linked target, fetches it, stamps and promotes it, and makes the coverage KPI printable", async () => {
    const organizationId = await organizations.create();
    const author = await createTestUser(organizationId);
    const repository = await seedRepository(organizationId);
    const landedBranchId = await seedBranch({
      organizationId,
      userId: author.id,
      ...repository,
      branchName: "landed",
      prNumber: LANDED_PR_NUMBER,
      linkedPrNumbers: [LANDED_PR_NUMBER],
      withoutPointer: true,
      pr: {
        prState: GitHubPRState.Merged,
        mergedAt: IN_WINDOW_MERGED_AT,
        additions: null,
        deletions: null,
        unverified: true,
      },
    });
    const seeded = await readPullRequest(organizationId, LANDED_PR_NUMBER);
    expect(seeded?.lastVerifiedAt).toBeNull();

    const ctx = scopeContext(organizationId, author.id);
    const before = await censusMergedPrVerification(
      ctx,
      WINDOW_START,
      WINDOW_END
    );

    expect(before).toEqual({
      hasSessionLinkedMergedPrs: true,
      hasVerifiedMergedPrs: false,
    });
    expect(isMergedPrPopulationUnmeasured(before)).toBe(true);
    const beforeKpis = await readDeliveryKpis(organizationId, author.id);
    expect(beforeKpis.get("merged")).toBe(0);
    expect(beforeKpis.get("mergedCount")).toBe(0);

    pointRead.mockResolvedValue(
      providerSuccess([LANDED_PR_NUMBER]) as Awaited<
        ReturnType<typeof getRepositoryPullRequestsByNumberWithProviderResult>
      >
    );

    const result = await reconcileTargetedSessionLinkedPullRequests(
      laneInput(organizationId, repository.repositoryId, author.id)
    );

    expect(result.targetNumbers).toEqual([LANDED_PR_NUMBER]);
    expect(pointRead).toHaveBeenCalledTimes(1);
    expect(pointRead.mock.calls[0]?.[3]).toEqual([LANDED_PR_NUMBER]);
    expect(
      result.status === GitHubProviderResultStatus.Success
        ? result.providerRead
        : null
    ).toBe(true);

    const reconciled = await readPullRequest(organizationId, LANDED_PR_NUMBER);
    expect(reconciled?.additions).toBe(LANDED_ADDITIONS);
    expect(reconciled?.deletions).toBe(LANDED_DELETIONS);
    expect(reconciled?.lastVerifiedAt).toEqual(NOW);
    expect(
      (await readBranchPointer(organizationId, landedBranchId))
        ?.currentPullRequestDetailId
    ).toBe(reconciled?.id);

    const after = await censusMergedPrVerification(
      ctx,
      WINDOW_START,
      WINDOW_END
    );
    expect(after.hasVerifiedMergedPrs).toBe(true);
    expect(isMergedPrPopulationUnmeasured(after)).toBe(false);
    const afterKpis = await readDeliveryKpis(organizationId, author.id);
    expect(afterKpis.get("merged")).toBe(1);
    expect(afterKpis.get("mergedCount")).toBe(1);
    expect(afterKpis.get("cost")).not.toBeNull();
  });

  it("issues no provider read when the org has no session-linked target", async () => {
    const organizationId = await organizations.create();
    const author = await createTestUser(organizationId);
    const repository = await seedRepository(organizationId);
    await seedBranch({
      organizationId,
      userId: author.id,
      ...repository,
      branchName: "unlinked",
      prNumber: 202,
      unlinked: true,
      pr: {
        prState: GitHubPRState.Merged,
        mergedAt: IN_WINDOW_MERGED_AT,
        additions: null,
        deletions: null,
        unverified: true,
      },
    });

    const result = await reconcileTargetedSessionLinkedPullRequests(
      laneInput(organizationId, repository.repositoryId, author.id)
    );

    expect(result.targetNumbers).toEqual([]);
    expect(pointRead).not.toHaveBeenCalled();
    expect(
      (await readPullRequest(organizationId, 202))?.lastVerifiedAt
    ).toBeNull();
  });

  it("excludes a local-only branch from the branch population and keeps the pushed one", async () => {
    const organizationId = await organizations.create();
    const author = await createTestUser(organizationId);
    const repository = await seedRepository(organizationId);
    const localOnlyBranchId = await seedBranch({
      organizationId,
      userId: author.id,
      ...repository,
      branchName: "local-only",
      prNumber: 303,
    });
    await makeLocalOnly(organizationId, localOnlyBranchId);
    await drainUntilQuiescent();
    const pushedBranchId = await seedBranch({
      organizationId,
      userId: author.id,
      ...repository,
      branchName: "pushed",
      prNumber: 304,
    });

    const scope = artifactScope(scopeContext(organizationId, author.id));
    const noPrBucket = async () => {
      const populationIds = await readBranchListPopulationIds(organizationId, {
        startDate: WINDOW_START,
        endDate: WINDOW_END,
        evaluationNow: WINDOW_END,
      });
      const buckets = await fetchBranchesWithoutPrBuckets(populationIds, scope);
      return buckets.find((bucket) => bucket.key === NO_PR_BUCKET_KEY)?.value;
    };

    expect(await noPrBucket()).toBe(1);

    await makeLocalOnly(organizationId, pushedBranchId);
    await drainUntilQuiescent();
    expect(await noPrBucket()).toBe(0);
  });
});
