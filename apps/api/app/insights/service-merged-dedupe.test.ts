import { GitHubPRState as ApiGitHubPRState } from "@repo/api/src/types/github";
import {
  InsightsPeriod,
  InsightsScope,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";
import { median } from "@repo/api/src/utils/math";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);

import { withDb } from "@repo/database";
import {
  expectAllOrgScoped,
  flattenRawSql,
  makeFakeDb,
  ORG,
} from "@/__tests__/support/insights/service.test-db";
import { MERGED_PR_SCAN_CAP } from "./merged-pr-queries";
import { insightsService } from "./service";
import { buildPrByRepoBuckets } from "./service/buckets";

const USER = "user-1";
const ORG_CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Org };
const NOW = new Date("2026-06-09T12:00:00.000Z");
const HOUR = 3_600_000;
const MERGED_AT = new Date("2026-06-08T00:00:00.000Z");

function foldStatement(rawQueries: unknown[]) {
  return rawQueries
    .map(flattenRawSql)
    .find(({ text }) => text.includes("WITH counting AS MATERIALIZED"));
}

function windowKeysAsked(rawQueries: unknown[]): string[] {
  return (foldStatement(rawQueries)?.values ?? []).flatMap((value) =>
    Array.isArray(value) ? value.map(String) : []
  );
}
function mergedPrRow(
  overrides: Partial<{
    id: string;
    number: number;
    githubId: string | null;
    additions: number | null;
    deletions: number | null;
    repositoryId: string | null;
    repositoryFullName: string;
    branchArtifactId: string;
    repository: { name: string } | null;
    branchArtifact: { createdAt: Date };
  }> = {}
) {
  return {
    mergedAt: MERGED_AT,
    prState: ApiGitHubPRState.Merged,
    id: "pr-1",
    number: 1,
    githubId: null,
    additions: null,
    deletions: null,
    repositoryId: null,
    repositoryFullName: "acme/closedloop-ai",
    branchArtifactId: "b1",
    repository: null,
    branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - HOUR) },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("insightsService.getDelivery — merged-PR dedupe (ISS-5411)", () => {
  it("counts pull requests, not projection rows, across every merged-PR facet", async () => {
    const twinOnSecondBranch = mergedPrRow({
      id: "pr-1-desktop",
      branchArtifactId: "b1-desktop",
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - 10 * HOUR) },
    });
    const adoptedAppRow = mergedPrRow({
      id: "pr-1-app",
      githubId: "gh-1",
      additions: 100,
      deletions: 50,
      repositoryId: "r1",
      repository: { name: "closedloop-ai" },
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - 2 * HOUR) },
    });
    const otherPr = mergedPrRow({
      id: "pr-2",
      number: 2,
      githubId: "gh-2",
      additions: 200,
      deletions: 50,
      repositoryId: "r2",
      repositoryFullName: "acme/web",
      branchArtifactId: "b2",
      repository: { name: "web" },
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - 4 * HOUR) },
    });
    const closedIdentityRows = [
      {
        id: "closed-1-app",
        number: 11,
        githubId: "gh-c1",
        repositoryFullName: "acme/closedloop-ai",
        repositoryId: "r1",
      },
      {
        id: "closed-1-desktop",
        number: 11,
        githubId: null,
        repositoryFullName: "acme/closedloop-ai",
        repositoryId: null,
      },
      {
        id: "closed-2",
        number: 12,
        githubId: "gh-c2",
        repositoryFullName: "acme/web",
        repositoryId: "r2",
      },
      {
        id: "closed-3",
        number: 13,
        githubId: "gh-c3",
        repositoryFullName: "acme/web",
        repositoryId: "r2",
      },
    ];
    const { db, wheres } = makeFakeDb({
      mergedPrs: [twinOnSecondBranch, adoptedAppRow, otherPr],
      closedPrs: closedIdentityRows,
    });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expectAllOrgScoped(wheres);

    const merged = result.kpis.find((k) => k.key === "merged");
    expect(merged?.value).toBe(2);
    expect(result.kpis.find((k) => k.key === "mergedCount")?.value).toBe(2);

    expect(result.kpis.find((k) => k.key === "mergedPrsScanned")?.value).toBe(
      2
    );

    expect(result.charts.prByState).toEqual([
      { key: ApiGitHubPRState.Merged, label: "Merged", value: 2 },
    ]);

    expect(
      result.charts.prTrend.points.find((point) => point.date === "2026-06-08")
        ?.values.merged
    ).toBe(2);

    expect(
      result.charts.prByRepo.find((bucket) => bucket.label === "closedloop-ai")
        ?.value
    ).toBe(1);
    expect(
      result.charts.prByRepo.reduce((total, bucket) => total + bucket.value, 0)
    ).toBe(2);

    expect(result.kpis.find((k) => k.key === "ttm")?.value).toBe(
      median([10 * HOUR, 4 * HOUR])
    );
    const lifespanTotal = result.charts.branchLifespan.reduce(
      (total, bucket) => total + bucket.value,
      0
    );
    expect(lifespanTotal).toBe(2);
    expect(
      result.charts.meanTimeToMerge.reduce(
        (total, bucket) => total + bucket.value,
        0
      )
    ).toBe(2);

    expect(result.kpis.find((k) => k.key === "merge-rate")?.value).toBe(40);
  });

  it("keeps a PR's merge interval when the dedupe winner was projected after the merge", async () => {
    const twinObservedBeforeMerge = mergedPrRow({
      id: "pr-1-desktop",
      branchArtifactId: "b1-desktop",
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - 10 * HOUR) },
    });
    const winnerProjectedAfterMerge = mergedPrRow({
      id: "pr-1-app",
      githubId: "gh-1",
      additions: 100,
      deletions: 50,
      repositoryId: "r1",
      repository: { name: "closedloop-ai" },
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() + HOUR) },
    });
    const { db } = makeFakeDb({
      mergedPrs: [winnerProjectedAfterMerge, twinObservedBeforeMerge],
    });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.kpis.find((k) => k.key === "ttm")?.value).toBe(10 * HOUR);
    expect(result.tileAvailability?.["kpi:ttm"]).toBe(
      InsightsTileAvailabilityState.Available
    );
    expect(
      result.charts.meanTimeToMerge.reduce(
        (total, bucket) => total + bucket.value,
        0
      )
    ).toBe(1);
    expect(
      result.charts.branchLifespan.reduce(
        (total, bucket) => total + bucket.value,
        0
      )
    ).toBe(1);
  });

  it("dedupes the prior window too, so the delta is not movement that never happened", async () => {
    const currentPr = mergedPrRow({
      id: "pr-9",
      number: 9,
      githubId: "gh-9",
      additions: 10,
      deletions: 10,
      repositoryId: "r1",
      branchArtifactId: "b9",
      repository: { name: "closedloop-ai" },
    });
    const priorIdentityRows = [
      {
        id: "prior-1-app",
        number: 1,
        githubId: "gh-p1",
        repositoryFullName: "acme/closedloop-ai",
        repositoryId: "r1",
      },
      {
        id: "prior-1-desktop",
        number: 1,
        githubId: null,
        repositoryFullName: "acme/closedloop-ai",
        repositoryId: null,
      },
      {
        id: "prior-2",
        number: 2,
        githubId: "gh-p2",
        repositoryFullName: "acme/web",
        repositoryId: "r2",
      },
    ];
    const { db, rawQueries } = makeFakeDb({
      mergedPrs: [currentPr],
      priorMergedPrs: priorIdentityRows,
    });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const merged = result.kpis.find((k) => k.key === "merged");
    expect(merged?.value).toBe(1);
    expect(merged?.deltaPct).toBe(-50);

    expect(windowKeysAsked(rawQueries)).toEqual(
      expect.arrayContaining(["current", "prior"])
    );
    expect(foldStatement(rawQueries)?.values).toContain(ORG);
  });

  it("does not count the prior window when there is none (the 'all' period)", async () => {
    const { db, rawQueries } = makeFakeDb({
      mergedPrs: [],
    });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );

    await insightsService.getDelivery(ORG_CTX, InsightsPeriod.All, NOW);

    expect(windowKeysAsked(rawQueries)).toContain("current");
    expect(windowKeysAsked(rawQueries)).not.toContain("prior");
    const mergedScan = rawQueries
      .map(flattenRawSql)
      .find(({ text }) => text.includes("SELECT p.id"));
    expect(mergedScan?.text).toContain("LIMIT ");
    expect(mergedScan?.values).toContain(MERGED_PR_SCAN_CAP);
  });
});

describe("buildPrByRepoBuckets", () => {
  const row = (
    overrides: Partial<{
      repositoryFullName: string | null;
      repository: { name: string } | null;
    }>
  ) =>
    ({
      mergedAt: MERGED_AT,
      repositoryId: null,
      repositoryFullName: null,
      branchArtifactId: "b",
      repository: null,
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - HOUR) },
      ...overrides,
    }) as Parameters<typeof buildPrByRepoBuckets>[0][number];

  it("merges App + desktop lanes for one repo across casing", () => {
    const lanes = [
      row({ repository: { name: "Foo-Bar" } }),
      row({ repositoryFullName: "acme/foo-bar" }),
      row({ repository: { name: "Widgets" } }),
    ];
    const buckets = buildPrByRepoBuckets(lanes, lanes);

    expect(buckets).toContainEqual({ label: "Foo-Bar", value: 2 });
    expect(buckets).toContainEqual({ label: "Widgets", value: 1 });
    expect(buckets).toHaveLength(2);
  });

  it("drops rows with neither repo identity", () => {
    const anonymous = [row({})];

    expect(buildPrByRepoBuckets(anonymous, anonymous)).toEqual([]);
  });

  it("keeps canonical casing supplied only by a row the dedupe dropped", () => {
    const survivor = row({ repositoryFullName: "acme/foo-bar" });
    const droppedAppTwin = row({ repository: { name: "Foo-Bar" } });

    expect(
      buildPrByRepoBuckets([survivor], [survivor, droppedAppTwin])
    ).toEqual([{ label: "Foo-Bar", value: 1 }]);
  });
});
