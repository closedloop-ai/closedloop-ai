import {
  type DeliveryInsightsResponse,
  InsightsTileAvailabilityState,
  insightsPeriodDays,
} from "@closedloop-ai/loops-api/insights";
import { BranchCoverageBucketKey } from "@closedloop-ai/loops-api/insights-branch-coverage";
import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { InsightsPeriod } from "@repo/api/src/types/insights";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import { branchSourcePersistentLogMessage } from "../src/main/branch/branch-read-boundaries.js";
import {
  type BranchSyncSource,
  getSharedBranchesServerListData,
  getSharedBranchesServerPage,
} from "../src/main/branch/shared-branches-api.js";
import {
  isDeliveryInsights,
  withLocalBranchCoverage,
} from "../src/main/dashboard/local-insights-branch-coverage.js";
import {
  type BranchListSnapshotRequest,
  readBranchListSnapshot,
} from "../src/main/database/branch-list-snapshot-read.js";
import { SHARED_BRANCHES_TRANSIENT_ERROR_CODE } from "../src/shared/shared-branches-contract.js";
import {
  type AcDb,
  insertCommitArtifact,
  insertPullRequestRow,
  seeder,
  withAcDb,
} from "./branch-reads-ac-test-helpers.js";
import {
  dbHostLifecycleThrowingSource,
  throwingSource,
} from "./shared-branches-test-helpers.js";

const NOW = new Date("2026-06-20T12:00:00.000Z");
const AFTER_WINDOW_END = new Date("2026-06-22T00:00:00.000Z");
const PERIODS = [
  InsightsPeriod.Week,
  InsightsPeriod.Month,
  InsightsPeriod.Quarter,
  InsightsPeriod.All,
] as const;

describe("withLocalBranchCoverage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AFTER_WINDOW_END);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(PERIODS)(
    "counts exactly the Local Branches page population for %s",
    (period) =>
      withAcDb(async (db) => {
        await seedBranches(db);
        const source = sourceOf(db);
        const snapshot = snapshotReader(db);
        const page = await getSharedBranchesServerPage(
          source,
          {
            ...stableUtcListWindow(insightsPeriodDays(period), NOW),
            pageMode: BranchListPageMode.Server,
          },
          snapshot
        );

        const result = await withLocalBranchCoverage(
          emptyDelivery(),
          source,
          period,
          snapshot,
          NOW
        );

        const buckets = result.charts.branchesWithoutPr;
        expect(page.total).toBeGreaterThan(0);
        expect(buckets.reduce((sum, bucket) => sum + bucket.value, 0)).toBe(
          page.total
        );
      })
  );

  it.each(PERIODS)(
    "reads the same Pull request facet as the full server page for %s",
    (period) =>
      withAcDb(async (db) => {
        await seedFacetCorpus(db);
        const source = sourceOf(db);
        const snapshot = snapshotReader(db);
        const request = {
          ...stableUtcListWindow(insightsPeriodDays(period), NOW),
          pageMode: BranchListPageMode.Server,
        };

        const page = await getSharedBranchesServerPage(
          source,
          request,
          snapshot
        );
        const list = await getSharedBranchesServerListData(
          source,
          request,
          snapshot
        );

        expect(list.facets?.pullRequests).toEqual(page.facets?.pullRequests);
        expect(list.total).toBe(page.total);
        expect(list.items.some((item) => item.repoFullName === null)).toBe(
          true
        );
      })
  );

  it("admits the Week window's UTC bounds inclusively and gates a branch named main on publication like any other", () =>
    withAcDb(async (db) => {
      await seedFacetCorpus(db);

      const list = await getSharedBranchesServerListData(
        sourceOf(db),
        {
          ...stableUtcListWindow(insightsPeriodDays(InsightsPeriod.Week), NOW),
          pageMode: BranchListPageMode.Server,
        },
        snapshotReader(db)
      );

      const names = list.items.map((item) => item.branchName);
      const mainRepos = list.items
        .filter((item) => item.branchName === "main")
        .map((item) => item.repoFullName);
      expect(mainRepos).toEqual(["acme/web"]);
      expect(names).toEqual(
        expect.arrayContaining([
          "at-start",
          "last-ms-of-end-day",
          "main",
          "marker-only",
        ])
      );
      expect(names).not.toContain("just-before-start");
      expect(names).not.toContain("just-after-end");
      expect(names).not.toContain("committed-in-january");
      expect(names).toContain("no-timestamp");
      expect(names).not.toContain("unpublished-with-pr");
    }));

  it("reads the server-mode facet whatever page mode the request names", () =>
    withAcDb(async (db) => {
      await seedFacetCorpus(db);
      const source = sourceOf(db);
      const snapshot = snapshotReader(db);
      const window = stableUtcListWindow(
        insightsPeriodDays(InsightsPeriod.Week),
        NOW
      );

      const server = await getSharedBranchesServerListData(
        source,
        { ...window, pageMode: BranchListPageMode.Server },
        snapshot
      );
      const unspecified = await getSharedBranchesServerListData(
        source,
        window,
        snapshot
      );

      expect(server.facets?.pullRequests).toBeDefined();
      expect(unspecified.facets?.pullRequests).toEqual(
        server.facets?.pullRequests
      );
    }));

  it("does not read the analytics evidence the Branches analytics read reads", () =>
    withAcDb(async (db) => {
      await seedFacetCorpus(db);
      const metricEvidence = vi.fn(db.readBranchMetricEventEvidence);
      const source = {
        ...sourceOf(db),
        readBranchMetricEventEvidence: metricEvidence,
      };

      await withLocalBranchCoverage(
        emptyDelivery(),
        source,
        InsightsPeriod.Week,
        snapshotReader(db),
        NOW
      );
      expect(metricEvidence).not.toHaveBeenCalled();

      await getSharedBranchAnalytics(source, {
        ...stableUtcListWindow(insightsPeriodDays(InsightsPeriod.Week), NOW),
        pageMode: BranchListPageMode.Server,
      });
      expect(metricEvidence).toHaveBeenCalled();
    }));

  it("splits the population by pull request and marks the chart Available", () =>
    withAcDb(async (db) => {
      await seedBranches(db);

      const result = await withLocalBranchCoverage(
        emptyDelivery(),
        sourceOf(db),
        InsightsPeriod.Week,
        snapshotReader(db),
        NOW
      );

      expect(result.charts.branchesWithoutPr).toEqual([
        expect.objectContaining({
          key: BranchCoverageBucketKey.HasPullRequest,
          value: 1,
        }),
        expect.objectContaining({
          key: BranchCoverageBucketKey.NoPullRequest,
          value: 1,
        }),
      ]);
      expect(result.tileAvailability?.["chart:branchesWithoutPr"]).toBe(
        InsightsTileAvailabilityState.Available
      );
      expect(result.tileAvailability?.["chart:checkStatus"]).toBe(
        InsightsTileAvailabilityState.Unavailable
      );
    }));

  it("counts a branch with several pull requests and no selected one as having a pull request", () =>
    withAcDb(async (db) => {
      await seedBranches(db);
      await insertPullRequestRow(db, {
        id: "pr-2",
        branch: "with-pr",
        prNumber: 43,
      });

      const result = await withLocalBranchCoverage(
        emptyDelivery(),
        sourceOf(db),
        InsightsPeriod.Week,
        snapshotReader(db),
        NOW
      );

      expect(result.charts.branchesWithoutPr).toEqual([
        expect.objectContaining({
          key: BranchCoverageBucketKey.HasPullRequest,
          value: 1,
        }),
        expect.objectContaining({
          key: BranchCoverageBucketKey.NoPullRequest,
          value: 1,
        }),
      ]);
    }));

  it("leaves the chart Unavailable when the list read fails", async () => {
    const delivery = emptyDelivery();

    const result = await withLocalBranchCoverage(
      delivery,
      throwingSource,
      InsightsPeriod.Week,
      failingSnapshot,
      NOW
    );

    expect(result).toBe(delivery);
    expect(result.tileAvailability?.["chart:branchesWithoutPr"]).toBe(
      InsightsTileAvailabilityState.Unavailable
    );
  });

  it("logs a failed coverage read under its own operation label", () => {
    const message = branchSourcePersistentLogMessage(
      "getSharedBranchesServerListData",
      new Error("read failed")
    );

    expect(message).toContain("operation=getSharedBranchesServerListData");
  });

  it("rethrows a db-host lifecycle failure so the IPC wrapper can redrive it", async () => {
    await expect(
      withLocalBranchCoverage(
        emptyDelivery(),
        dbHostLifecycleThrowingSource,
        InsightsPeriod.Week,
        dbHostExitedSnapshot,
        NOW
      )
    ).rejects.toThrow(SHARED_BRANCHES_TRANSIENT_ERROR_CODE);
  });

  it("recognises only the Delivery section's shape", () => {
    expect(isDeliveryInsights(emptyDelivery())).toBe(true);
    expect(isDeliveryInsights({ kpis: [], charts: {} })).toBe(false);
    expect(isDeliveryInsights(null)).toBe(false);
  });
});

async function seedBranches(db: AcDb): Promise<void> {
  const seed = seeder(db);
  await seed.session("s1");
  for (const branch of ["with-pr", "no-pr"]) {
    const artifactId = await seed.branch({
      branch,
      firstPushedAt: "2026-06-18T10:00:00.000Z",
    });
    await seed.link({ session: "s1", artifactId, method: "git_push" });
  }
  await insertPullRequestRow(db, { id: "pr-1", branch: "with-pr" });
}

const BOUNDARY_COMMITS: Record<string, string> = {
  "just-before-start": "2026-06-13T23:59:59.999Z",
  "at-start": "2026-06-14T00:00:00.000Z",
  "last-ms-of-end-day": "2026-06-20T23:59:59.999Z",
  "just-after-end": "2026-06-21T00:00:00.000Z",
  "committed-in-january": "2026-01-02T00:00:00.000Z",
};

async function seedFacetCorpus(db: AcDb): Promise<void> {
  const seed = seeder(db);
  await seed.session("s1");
  const branches: {
    branch: string;
    repo: string | null;
    firstPushedAt: string | null;
    method?: string;
  }[] = [
    {
      branch: "multi-pr",
      repo: "acme/web",
      firstPushedAt: "2026-06-18T10:00:00.000Z",
    },
    {
      branch: "single-pr",
      repo: "acme/web",
      firstPushedAt: "2026-06-19T10:00:00.000Z",
    },
    {
      branch: "other-repo",
      repo: "acme/api",
      firstPushedAt: "2026-06-14T00:00:00.000Z",
    },
    {
      branch: "null-repo",
      repo: null,
      firstPushedAt: "2026-06-20T11:00:00.000Z",
    },
    {
      branch: "old",
      repo: "acme/web",
      firstPushedAt: "2026-01-02T00:00:00.000Z",
    },
    { branch: "no-timestamp", repo: "acme/web", firstPushedAt: null },
    {
      branch: "main",
      repo: "acme/web",
      firstPushedAt: "2026-06-17T10:00:00.000Z",
    },
    {
      branch: "main",
      repo: "acme/api",
      firstPushedAt: null,
      method: "git_commit",
    },
    {
      branch: "marker-only",
      repo: "acme/api",
      firstPushedAt: "2026-06-16T10:00:00.000Z",
      method: "git_commit",
    },
    {
      branch: "unpublished-with-pr",
      repo: "acme/web",
      firstPushedAt: null,
      method: "git_commit",
    },
    ...Object.keys(BOUNDARY_COMMITS).map((branch) => ({
      branch,
      repo: "acme/web",
      firstPushedAt: "2026-06-18T10:00:00.000Z",
    })),
  ];
  for (const { method, ...entry } of branches) {
    const artifactId = await seed.branch(entry);
    const session =
      entry.branch in BOUNDARY_COMMITS ? `s-${entry.branch}` : "s1";
    if (session !== "s1") {
      await seed.session(session);
    }
    await seed.link({
      session,
      artifactId,
      method: method ?? "git_push",
    });
  }
  for (const [branch, committedAt] of Object.entries(BOUNDARY_COMMITS)) {
    await insertCommitArtifact(db, {
      id: `commit-${branch}`,
      session: `s-${branch}`,
      branch,
      committedAt,
    });
  }
  await insertPullRequestRow(db, {
    id: "pr-a",
    branch: "multi-pr",
    prNumber: 1,
  });
  await insertPullRequestRow(db, {
    id: "pr-b",
    branch: "multi-pr",
    prNumber: 2,
  });
  await insertPullRequestRow(db, {
    id: "pr-c",
    branch: "single-pr",
    prNumber: 3,
  });
  await insertPullRequestRow(db, {
    id: "pr-d",
    branch: "unpublished-with-pr",
    prNumber: 4,
  });
  await insertPullRequestRow(db, { id: "pr-e", branch: "main", prNumber: 5 });
}

function sourceOf(db: AcDb): BranchSyncSource {
  return {
    prisma: db.prisma,
    readBranchCanonicalActivityRows: db.readBranchCanonicalActivityRows,
    readBranchMetricEventEvidence: db.readBranchMetricEventEvidence,
    syncSource: db.syncSource,
  };
}

function snapshotReader(db: AcDb) {
  return (request: BranchListSnapshotRequest) =>
    readBranchListSnapshot(db.prisma, request);
}

function dbHostExitedSnapshot(): never {
  throw new Error("db-host exited (code: 1)");
}

function failingSnapshot(): never {
  throw new Error("the list snapshot read fails");
}

function emptyDelivery(): DeliveryInsightsResponse {
  const unavailable = InsightsTileAvailabilityState.Unavailable;
  return {
    kpis: [],
    tileAvailability: {
      "chart:branchesWithoutPr": unavailable,
      "chart:branchesWithoutPr:donut": unavailable,
      "chart:checkStatus": unavailable,
    },
    charts: {
      prTrend: { series: [], points: [] },
      prByRepo: [],
      meanTimeToMerge: [],
      prByState: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  };
}
