import { COST_KPI_SUB } from "@closedloop-ai/loops-api/insights";
import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { GitHubPRState as ApiGitHubPRState } from "@repo/api/src/types/github";
import {
  InsightsGitHubProvenanceState,
  InsightsPeriod,
  InsightsScope,
  InsightsTileAvailabilityState,
  KpiFormat,
} from "@repo/api/src/types/insights";
import { median } from "@repo/api/src/utils/math";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);

import { ChecksStatus, withDb } from "@repo/database";
import {
  type BranchPopulationRow,
  branchCandidateReadValues,
  branchPrCountFrom,
  checkStatusGroupsFrom,
  collectKey,
  expectAllOrgScoped,
  findRawSql,
  flattenRawSql,
  hasEmptyInPredicate,
  hasOwnedPrArm,
  identityRow,
  makeFakeDb,
  makeInsightsUserGrant,
  ORG,
} from "@/__tests__/support/insights/service.test-db";
import { MERGED_PR_SCAN_CAP } from "./merged-pr-queries";
import { insightsService } from "./service";
import { bucketCountByDay } from "./service/buckets";
import { minDate, reportDeltaFor, resolvePeriodRange } from "./service/period";

const USER = "user-1";
const TEAM = "team-1";
const ORG_CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Org };
const ME_CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Me };
const TEAM_CTX = {
  organizationId: ORG,
  userId: USER,
  scope: InsightsScope.Team,
  teamId: TEAM,
};
const TEAM_CTX_WITHOUT_ID = {
  organizationId: ORG,
  userId: USER,
  scope: InsightsScope.Team,
};
const NOW = new Date("2026-06-09T12:00:00.000Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;

beforeEach(() => {
  vi.mocked(withDb).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("insightsService.getDelivery", () => {
  it("computes delivery KPIs and charts from org-scoped data", async () => {
    const mergedAt = new Date("2026-06-09T02:00:00.000Z");
    const openedAt = new Date(mergedAt.getTime() - 2 * HOUR);
    const { db, wheres } = makeFakeDb({
      mergedPrs: [
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-1",
          number: 1,
          githubId: "gh-1",
          additions: 100,
          deletions: 50,
          repositoryId: "r1",
          repositoryFullName: "acme/closedloop-ai",
          branchArtifactId: "b1",
          repository: { name: "closedloop-ai" },
          branchArtifact: { createdAt: openedAt },
        },
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-2",
          number: 2,
          githubId: "gh-2",
          additions: 200,
          deletions: 50,
          repositoryId: "r2",
          repositoryFullName: "acme/web",
          branchArtifactId: "b2",
          repository: { name: "web" },
          branchArtifact: { createdAt: new Date(mergedAt.getTime() - 5 * DAY) },
        },
      ],
      checkStatusGroups: [
        { checksStatus: "PASSING", _count: { _all: 9 } },
        { checksStatus: "FAILING", _count: { _all: 1 } },
      ],
      branchListPopulationIds: ["branch-1"],
      costSum: 412.5,
      closedPrs: [identityRow("closed-1", 11)],
      priorMergedPrs: [identityRow("prior-1", 12)],
      counts: (where) => {
        const branchArtifact = where.branchArtifact as
          | Record<string, unknown>
          | undefined;
        if (branchArtifact && "createdAt" in branchArtifact) {
          return where.prState === ApiGitHubPRState.Merged ? 2 : 4;
        }
        if (hasOwnedPrArm(where, "none")) {
          return 3;
        }
        if (hasOwnedPrArm(where, "some")) {
          return 7;
        }
        const mergedAt = where.mergedAt as
          | { lte?: unknown; lt?: unknown }
          | undefined;
        if (
          where.prState === ApiGitHubPRState.Merged &&
          mergedAt?.lte !== undefined
        ) {
          return 2;
        }
        return 1;
      },
    });
    installDb(db);

    const result = await insightsService.getDelivery(
      { ...ORG_CTX, timeZone: "America/New_York" },
      InsightsPeriod.Quarter,
      NOW
    );

    expectAllOrgScoped(wheres);

    expect(vi.mocked(withDb).mock.calls.length).toBe(11);

    const merged = result.kpis.find((k) => k.key === "merged");
    expect(merged?.value).toBe(2);
    expect(merged?.deltaPct).toBe(100);

    const mergedCount = result.kpis.find((k) => k.key === "mergedCount");
    expect(mergedCount?.value).toBe(2);

    const cost = result.kpis.find((k) => k.key === "cost");
    expect(cost?.value).toBe(412.5);
    expect(cost?.format).toBe(KpiFormat.Currency);

    const kloc = result.kpis.find((k) => k.key === "kloc");
    expect(kloc?.value).toBe(0.4);

    const mergedKloc = result.kpis.find((k) => k.key === "mergedKloc");
    expect(mergedKloc?.value).toBe(0.4);

    const ttm = result.kpis.find((k) => k.key === "ttm");
    expect(ttm?.format).toBe(KpiFormat.Duration);

    const mergeRate = result.kpis.find((k) => k.key === "merge-rate");
    expect(mergeRate?.value).toBe(67);
    expect(result.tileAvailability).toMatchObject({
      "kpi:merge-rate": InsightsTileAvailabilityState.Available,
      "kpi:merged": InsightsTileAvailabilityState.Available,
      "kpi:ttm": InsightsTileAvailabilityState.Available,
      "chart:checkStatus": InsightsTileAvailabilityState.Available,
    });
    expect(result.tileAvailability?.["chart:prTrend"]).toBeUndefined();
    expect(result.githubProvenance?.state).toBe(
      InsightsGitHubProvenanceState.Active
    );

    expect(result.charts.checkStatus).toEqual([
      { key: "PASSING", label: "Passing", value: 9 },
      { key: "FAILING", label: "Failing", value: 1 },
    ]);
    expect(result.charts.branchesWithoutPr).toEqual([
      { key: "has-pr", label: "Has a pull request", value: 7 },
      { key: "no-pr", label: "No pull request", value: 3 },
    ]);
    expect(result.charts.prByRepo[0].value).toBe(1);
    expect(result.charts.prByState).toEqual([
      { key: ApiGitHubPRState.Merged, label: "Merged", value: 2 },
    ]);
    const day = "2026-06-08";
    const prPoints = result.charts.prTrend.points;
    const klocPoints = result.charts.klocTrend?.points;
    expect(prPoints.find((p) => p.date === day)?.values.merged).toBe(2);
    expect(klocPoints?.find((p) => p.date === day)?.values.kloc).toBe(0.4);
  });

  it("sends the raw cost aggregate, so a sub-cent total is not rounded to zero (ISS-4919)", async () => {
    const { db } = makeFakeDb({ costSum: 0.004, counts: () => 0 });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const cost = result.kpis.find((k) => k.key === "cost");
    expect(cost?.value).toBe(0.004);
    expect(cost?.value).not.toBe(0);
    expect(cost?.format).toBe(KpiFormat.Currency);
  });

  it("keeps sub-cent cost detail all the way below the 4dp render floor (ISS-4919)", async () => {
    const { db } = makeFakeDb({ costSum: 0.000_01, counts: () => 0 });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const cost = result.kpis.find((k) => k.key === "cost");
    expect(cost?.value).toBe(0.000_01);
  });

  it("captions the cost KPI with the shared basis constant, never a billed-money claim", async () => {
    const { db } = makeFakeDb({ costSum: 412.5, counts: () => 0 });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const cost = result.kpis.find((k) => k.key === "cost");
    expect(cost?.sub).toBe(COST_KPI_SUB);
    expect(cost?.sub.toLowerCase()).not.toContain("spend");
  });

  it("marks org delivery provenance disconnected without an active GitHub installation", async () => {
    const { db } = makeFakeDb({
      activeInstallation: null,
      counts: () => 0,
    });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.githubProvenance?.state).toBe(
      InsightsGitHubProvenanceState.Disconnected
    );
  });

  it("marks org delivery provenance active with a valid user OAuth grant and no App installation", async () => {
    const { db } = makeFakeDb({
      activeInstallation: null,
      counts: () => 0,
      userGrant: makeInsightsUserGrant(),
    });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.githubProvenance?.state).toBe(
      InsightsGitHubProvenanceState.Active
    );
  });

  it.each([
    {
      name: "revoked",
      userGrant: makeInsightsUserGrant({ revokedAt: NOW }),
    },
  ])(
    "keeps org delivery provenance disconnected for $name user OAuth grants",
    async ({ userGrant }) => {
      const { db } = makeFakeDb({
        activeInstallation: null,
        counts: () => 0,
        userGrant,
      });
      installDb(db);

      const result = await insightsService.getDelivery(
        ORG_CTX,
        InsightsPeriod.Quarter,
        NOW
      );

      expect(result.githubProvenance?.state).toBe(
        InsightsGitHubProvenanceState.Disconnected
      );
    }
  );

  it("suppresses the delta when there is no full prior period (FEA-2233)", async () => {
    const mergedAt = new Date("2026-06-08T00:00:00.000Z");
    const { db } = makeFakeDb({
      mergedPrs: [
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          repositoryId: "r1",
          branchArtifactId: "b1",
          repository: { name: "closedloop-ai" },
          branchArtifact: { createdAt: new Date(mergedAt.getTime() - HOUR) },
        },
      ],
      earliest: new Date(NOW.getTime() - 100 * DAY),
      pullRequestFacts: { merged: 1, priorMerged: 1 },
    });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const merged = result.kpis.find((k) => k.key === "merged");
    expect(merged?.value).toBe(1);
    expect(merged?.deltaPct).toBeNull();
  });

  it("requires merged rows to have bounded merge timestamps for date windows", async () => {
    const { db, rawQueries } = makeFakeDb({
      mergedPrs: [],
      counts: () => 0,
    });
    installDb(db);

    await insightsService.getDelivery(ORG_CTX, InsightsPeriod.Quarter, NOW);

    const mergedScan = findRawSql(rawQueries, "SELECT p.id");
    expect(mergedScan.text).toContain("p.pr_state = ");
    expect(mergedScan.text).toContain("p.merged_at >= ");
    expect(mergedScan.text).toContain("p.merged_at <= ");
    expect(mergedScan.text).toContain("a.organization_id = ");
    expect(mergedScan.text).toContain("p.last_verified_at IS NOT NULL");
    expect(mergedScan.text).toContain("FROM artifact_links al");
    expect(mergedScan.values).toContain(ApiGitHubPRState.Merged);
    expect(mergedScan.values).toContain(ORG);

    expect(mergedScan.text).not.toContain("p.merged_at IS NULL");
  });

  it("caps the merged-PR scan newest-first and sources the count from the shared fold (FEA-2878, ISS-12408)", async () => {
    const mergedAt = new Date("2026-06-08T00:00:00.000Z");
    const { db, mergedFindArgs, rawQueries } = makeFakeDb({
      mergedPrs: [
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          repositoryId: "r1",
          branchArtifactId: "b1",
          repository: { name: "closedloop-ai" },
          branchArtifact: { createdAt: new Date(mergedAt.getTime() - HOUR) },
        },
      ],
      pullRequestFacts: { merged: 5000 },
    });
    installDb(db);

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.All,
      NOW
    );

    expect(result.kpis.find((k) => k.key === "merged")?.value).toBe(5000);
    expect(result.charts.prByState).toEqual([
      { key: ApiGitHubPRState.Merged, label: "Merged", value: 5000 },
    ]);

    const mergedScan = findRawSql(rawQueries, "SELECT p.id");
    expect(mergedScan.text).toContain("ORDER BY p.merged_at DESC, p.id ASC");
    expect(mergedScan.text).toContain("LIMIT ");
    expect(mergedScan.values).toContain(MERGED_PR_SCAN_CAP);

    expect(mergedFindArgs).toHaveLength(1);
    expect(mergedFindArgs[0]).toMatchObject({
      where: { id: { in: ["merged-pr-1"] } },
    });
    expect(mergedFindArgs[0]).not.toHaveProperty("take");
  });
});

describe("insightsService.getUtilization", () => {
  it("computes sessions, runtime and reviewer load", async () => {
    const { db, rawQueries, wheres } = makeFakeDb({
      sessionRollupRows: [
        { status: "completed", n: 1, runtimeSeconds: 2 * 3600 },
        { status: "active", n: 1, runtimeSeconds: 0 },
      ],
      userBreakdownRows: [
        {
          userId: "u1",
          firstName: "Ada",
          lastName: "Lovelace",
          email: "ada@x.io",
          n: 2,
        },
      ],
      reviewerLoadRows: [
        {
          reviewer: "claude",
          reviewed: 3,
          approved: 2,
          median_wait_ms: HOUR,
        },
        {
          reviewer: "codex",
          reviewed: 1,
          approved: 0,
          median_wait_ms: null,
        },
      ],
      counts: () => 5,
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      ORG_CTX,
      InsightsPeriod.Month,
      NOW
    );

    expectAllOrgScoped(wheres);
    const reviewerSql = findRawSql(rawQueries, "author_login");
    expect(reviewerSql.text).toContain("a.organization_id");
    expect(reviewerSql.values).toContain(ORG);
    expect(vi.mocked(withDb).mock.calls.length).toBe(13);
    expect(result.kpis.find((k) => k.key === "sessions")?.value).toBe(2);
    expect(result.kpis.find((k) => k.key === "runtime")?.value).toBe(2 * HOUR);
    expect(result.charts.sessionsByStatus).toEqual([
      { key: "Active", label: "Active", value: 1 },
      { key: "Completed", label: "Completed", value: 1 },
    ]);
    expect(result.charts.userBreakdown).toEqual([
      { key: "u1", label: "Ada Lovelace", value: 2 },
    ]);
    expect(result.charts.reviewerLoad).toEqual([
      { reviewer: "claude", reviewed: 3, approved: 2, medianWaitMs: HOUR },
      { reviewer: "codex", reviewed: 1, approved: 0, medianWaitMs: null },
    ]);
    expect(result.tileAvailability).toMatchObject({
      "kpi:backlog": InsightsTileAvailabilityState.Available,
      "chart:reviewQueue": InsightsTileAvailabilityState.Available,
      "chart:reviewQueue:donut": InsightsTileAvailabilityState.Available,
      "chart:reviewerLoad": InsightsTileAvailabilityState.Available,
    });
  });

  it("aggregates event count, daily volume and by-type buckets in the DB", async () => {
    const { db, rawQueries } = makeFakeDb({
      eventTypeGroups: [
        { eventType: "tool_use", _count: { _all: 10 } },
        { eventType: "tool-use", _count: { _all: 5 } },
        { eventType: "message", _count: { _all: 20 } },
      ],
      eventVolumeRows: [
        { day: "2026-06-08", n: 7 },
        { day: "2026-06-09", n: 3 },
      ],
      sessionActivityRows: [
        { day: "2026-06-08", n: 4 },
        { day: "2026-06-09", n: 6 },
      ],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      ORG_CTX,
      InsightsPeriod.Month,
      NOW
    );

    expect(result.kpis.find((k) => k.key === "events")?.value).toBe(35);
    expect(result.charts.eventsByType).toEqual([
      { key: "Message", label: "Message", value: 20 },
      { key: "Tool Use", label: "Tool Use", value: 15 },
    ]);
    expect(
      result.charts.eventVolume?.points.find((p) => p.date === "2026-06-08")
        ?.values.events
    ).toBe(7);
    expect(
      result.charts.eventVolume?.points.find((p) => p.date === "2026-06-09")
        ?.values.events
    ).toBe(3);
    expect(
      result.charts.eventActivity?.points.find((p) => p.date === "2026-06-08")
        ?.values.sessions
    ).toBe(4);
    expect(
      result.charts.eventActivity?.points.find((p) => p.date === "2026-06-09")
        ?.values.sessions
    ).toBe(6);

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("a.organization_id");
    expect(raw.values).toContain(ORG);
  });

  it("falls back to UTC session-activity bucketing when Postgres rejects the requester timezone (FEA-2877)", async () => {
    const { db } = makeFakeDb({
      counts: () => 0,
      failTimeZoneActivity: true,
      sessionActivityRows: [{ day: "2026-06-08", n: 9 }],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "America/Ciudad_Juarez" },
      InsightsPeriod.Month,
      NOW
    );

    expect(
      result.charts.eventActivity?.points.find((p) => p.date === "2026-06-08")
        ?.values.sessions
    ).toBe(9);
  });

  it("falls back to UTC event-volume bucketing when Postgres rejects the requester timezone (FEA-3465)", async () => {
    const { db } = makeFakeDb({
      counts: () => 0,
      failTimeZoneEvents: true,
      eventVolumeRows: [{ day: "2026-06-08", n: 7 }],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "America/Ciudad_Juarez" },
      InsightsPeriod.Month,
      NOW
    );

    expect(
      result.charts.eventVolume?.points.find((p) => p.date === "2026-06-08")
        ?.values.events
    ).toBe(7);
  });

  it("computes the Event Activity heatmap (day×hour Human/Agent split) in the DB (FEA-3684)", async () => {
    const { db, rawQueries } = makeFakeDb({
      counts: () => 0,
      activityHeatmapRows: [
        { day: "2026-06-09", hour: 14, human: 1, agent: 8 },
        { day: "2026-06-08", hour: 9, human: 3, agent: 5 },
      ],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      ORG_CTX,
      InsightsPeriod.Month,
      NOW
    );

    const heatmap = result.charts.activityHeatmap;
    expect(heatmap?.cells).toEqual([
      { day: "2026-06-08", hour: 9, human: 3, agent: 5 },
      { day: "2026-06-09", hour: 14, human: 1, agent: 8 },
    ]);
    expect(heatmap?.days).toContain("2026-06-08");
    expect(heatmap?.days).toContain("2026-06-09");

    const raw = findRawSql(rawQueries, "metadata -> 'messages'");
    expect(raw.text).toContain("a.organization_id");
    expect(raw.values).toContain(ORG);
    expect(raw.text).toContain("entrypoint");
    expect(raw.text).toContain("permissionMode");
    expect(raw.text).toContain("agent_session_token_events");
  });

  it("falls back to UTC heatmap bucketing when Postgres rejects the requester timezone (FEA-3684)", async () => {
    const { db } = makeFakeDb({
      counts: () => 0,
      failTimeZoneHeatmap: true,
      activityHeatmapRows: [{ day: "2026-06-08", hour: 9, human: 2, agent: 4 }],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "America/Ciudad_Juarez" },
      InsightsPeriod.Month,
      NOW
    );

    expect(result.charts.activityHeatmap?.cells).toEqual([
      { day: "2026-06-08", hour: 9, human: 2, agent: 4 },
    ]);
  });

  it("buckets the raw event-volume query in the viewer's timezone (FEA-2881)", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "America/New_York" },
      InsightsPeriod.Quarter,
      NOW
    );

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("AT TIME ZONE");
    expect(raw.values).toContain("America/New_York");
  });

  it("normalizes an offset-style timezone to Etc/GMT before PG bucketing (FEA-2881)", async () => {
    const { db, rawQueries } = makeFakeDb({
      counts: () => 0,
      eventVolumeRows: [{ day: "2026-06-09", n: 4 }],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "+01:00" },
      InsightsPeriod.Quarter,
      NOW
    );

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("AT TIME ZONE");
    expect(raw.values).toContain("Etc/GMT-1");
    expect(raw.values).not.toContain("+01:00");
    expect(
      result.charts.eventVolume?.points.find((p) => p.date === "2026-06-09")
        ?.values.events
    ).toBe(4);
  });

  it("falls back to UTC bucketing for a non-canonicalizable offset timezone (FEA-2881)", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "+05:30" },
      InsightsPeriod.Quarter,
      NOW
    );

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).not.toContain("AT TIME ZONE");
    expect(raw.values).not.toContain("+05:30");
  });

  it("leaves the raw event-volume query UTC-bucketed when no timezone is set", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(ORG_CTX, InsightsPeriod.Quarter, NOW);

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).not.toContain("AT TIME ZONE");
  });

  it("scopes the raw event-volume query to the current user under me scope", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(ME_CTX, InsightsPeriod.Quarter, NOW);

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("a.organization_id");
    expect(raw.text).toContain("a.created_by_id");
    expect(raw.values).toContain(ORG);
    expect(raw.values).toContain(USER);
  });

  it("scopes the raw event-volume query to team membership under team scope", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(TEAM_CTX, InsightsPeriod.Quarter, NOW);

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("a.organization_id");
    expect(raw.text).toContain("team_members");
    expect(raw.values).toContain(ORG);
    expect(raw.values).toContain(TEAM);
  });

  it("buckets the raw event-volume query in the caller's timezone (FEA-2880)", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "America/New_York" },
      InsightsPeriod.Quarter,
      NOW
    );

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("AT TIME ZONE 'UTC' AT TIME ZONE");
    expect(raw.values).toContain("America/New_York");
  });

  it("enumerates event-volume points in the caller's local calendar (FEA-2880)", async () => {
    const nearMidnightNow = new Date("2026-06-09T02:00:00.000Z");
    const { db } = makeFakeDb({
      counts: () => 0,
      eventVolumeRows: [{ day: "2026-06-02", n: 5 }],
    });
    installDb(db);

    const result = await insightsService.getUtilization(
      { ...ORG_CTX, timeZone: "America/New_York" },
      InsightsPeriod.Week,
      nearMidnightNow
    );

    const points = result.charts.eventVolume?.points ?? [];
    expect(points[0]?.date).toBe("2026-06-02");
    expect(points.find((p) => p.date === "2026-06-02")?.values.events).toBe(5);
    expect(points.some((p) => p.date === "2026-06-09")).toBe(false);
  });

  it("fails the raw event-volume query closed when team scope lacks a teamId", async () => {
    const { db, rawQueries } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    await insightsService.getUtilization(
      TEAM_CTX_WITHOUT_ID,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(rawQueries.length).toBeGreaterThan(0);
    const raw = findRawSql(rawQueries, "date_trunc('day', e.event_created_at");
    expect(raw.text).toContain("false");
    expect(raw.text).not.toContain("team_members");
    expect(raw.values).not.toContain(TEAM);
  });
});

describe("insightsService.getAgents", () => {
  it("computes tokens, distinct models and model spend breakdown", async () => {
    const { db, wheres } = makeFakeDb({
      tokenUsage: [
        {
          model: "opus",
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
          estimatedCost: 1.5,
        },
        {
          model: "sonnet",
          inputTokens: 30,
          outputTokens: 20,
          cacheReadTokens: 3,
          cacheWriteTokens: 2,
          estimatedCost: 0.5,
        },
      ],
      toolUseSum: 42,
      toolRunsByDayRows: [{ day: "2026-06-08", n: 42 }],
      toolUsageGroups: [
        { toolName: "Bash", _count: { _all: 12 } },
        { toolName: "Read", _count: { _all: 30 } },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expectAllOrgScoped(wheres);
    expect(vi.mocked(withDb).mock.calls.length).toBe(13);
    expect(result.kpis.find((k) => k.key === "tokens")?.value).toBe(200);
    expect(result.kpis.find((k) => k.key === "input-tokens")?.value).toBe(130);
    expect(result.kpis.find((k) => k.key === "output-tokens")?.value).toBe(70);
    expect(result.kpis.find((k) => k.key === "cache-tokens")?.value).toBe(20);
    expect(result.kpis.find((k) => k.key === "models")?.value).toBe(2);
    expect(result.kpis.find((k) => k.key === "tool-runs")?.value).toBe(42);
    expect(result.charts.tokenDistribution).toEqual([
      { key: "input", label: "Input", value: 130 },
      { key: "output", label: "Output", value: 70 },
      { key: "cache-read", label: "Cache read", value: 13 },
      { key: "cache-write", label: "Cache write", value: 7 },
    ]);
    expect(result.charts.modelBreakdown).toEqual([
      { key: "opus", label: "opus", value: 1.5 },
      { key: "sonnet", label: "sonnet", value: 0.5 },
    ]);
    expect(
      result.charts.toolRunsOverTime?.points.find(
        (point) => point.date === "2026-06-08"
      )?.values["tool-runs"]
    ).toBe(42);
    expect(result.charts.toolUsage).toEqual([
      { key: "Read", label: "Read", value: 30 },
      { key: "Bash", label: "Bash", value: 12 },
    ]);
  });

  it("labelizes and merges the DB-grouped agent status/type buckets and scopes the raw query to the org", async () => {
    const { db, rawQueries } = makeFakeDb({
      agentStatusBuckets: [
        { bucket: "in_progress", n: 3 },
        { bucket: "in-progress", n: 2 },
        { bucket: "unknown", n: 1 },
      ],
      agentTypeBuckets: [
        { bucket: "sub-agent", n: 4 },
        { bucket: "root", n: 1 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.charts.agentsByStatus).toEqual([
      { key: "In Progress", label: "In Progress", value: 5 },
      { key: "Unknown", label: "Unknown", value: 1 },
    ]);
    expect(result.charts.agentsByType).toEqual([
      { key: "Sub Agent", label: "Sub Agent", value: 4 },
      { key: "Root", label: "Root", value: 1 },
    ]);

    const agentRaws = rawQueries
      .map((sql) => flattenRawSql(sql))
      .filter(
        (raw) =>
          raw.text.includes("jsonb_array_elements") &&
          raw.text.includes("GROUPING SETS")
      );
    expect(agentRaws).toHaveLength(1);
    expect(agentRaws[0]?.text).toContain("a.organization_id");
    expect(agentRaws[0]?.values).toContain(ORG);
  });

  it("builds the model-usage series from the DB-bucketed spend rows and scopes the raw query to the org", async () => {
    const { db, wheres, rawQueries } = makeFakeDb({
      tokenUsage: [
        { model: "opus", estimatedCost: 1.5 },
        { model: "sonnet", estimatedCost: 0.5 },
      ],
      modelUsageRows: [
        { day: "2026-06-08", model: "opus", cost: 1.5, tokens: 165 },
        { day: "2026-06-08", model: "sonnet", cost: 0.5, tokens: 55 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const series = result.charts.modelUsageOverTime;
    expect(series?.series.map((s) => s.key)).toEqual(["opus", "sonnet"]);
    const day = series?.points.find((p) => p.date === "2026-06-08");
    expect(day?.values.opus).toBe(1.5);
    expect(day?.values.sonnet).toBe(0.5);

    const tokens = result.charts.modelTokensOverTime;
    expect(tokens?.series.map((s) => s.key)).toEqual(["opus", "sonnet"]);
    const tokenDay = tokens?.points.find((p) => p.date === "2026-06-08");
    expect(tokenDay?.values.opus).toBe(165);
    expect(tokenDay?.values.sonnet).toBe(55);

    expectAllOrgScoped(wheres);
    const tokenRaw = findRawSql(rawQueries, "AS tokens");
    expect(tokenRaw?.text).toContain("a.organization_id");
    expect(tokenRaw?.values).toContain(ORG);
    expect(tokenRaw?.text).toContain("input_tokens");
    expect(tokenRaw?.text).toContain("cache_write_tokens");
  });

  it("builds the tool-run series from the DB-bucketed sums and scopes the raw query to the org", async () => {
    const { db, wheres, rawQueries } = makeFakeDb({
      toolRunsByDayRows: [{ day: "2026-06-08", n: 42 }],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(
      result.charts.toolRunsOverTime?.points.find(
        (point) => point.date === "2026-06-08"
      )?.values["tool-runs"]
    ).toBe(42);

    expectAllOrgScoped(wheres);
    const toolRunRaw = rawQueries
      .map((sql) => flattenRawSql(sql))
      .find((raw) => raw.text.includes("tool_use_count"));
    expect(toolRunRaw?.text).toContain("a.organization_id");
    expect(toolRunRaw?.values).toContain(ORG);
  });

  it("reads the agent-pipeline graph in one org-scoped round-trip and maps its rows onto the response (FEA-3537)", async () => {
    const { db, rawQueries } = makeFakeDb({
      agentPipelineNodes: [
        {
          subagent_type: "reviewer",
          total: 10,
          completed: 8,
          errors: 2,
          sessions: 6,
          avg_duration: 120,
        },
        {
          subagent_type: "planner",
          total: 4,
          completed: 4,
          errors: 0,
          sessions: 4,
          avg_duration: null,
        },
      ],
      agentPipelineEdges: [
        { source: "planner", target: "reviewer", weight: 5 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const pipeline = result.charts.agentPipeline;
    expect(pipeline?.nodes).toHaveLength(2);
    expect(
      pipeline?.nodes.find((node) => node.subagentType === "reviewer")
    ).toMatchObject({
      total: 10,
      completed: 8,
      errors: 2,
      sessions: 6,
      successRate: 80,
      avgDuration: 120,
    });
    expect(
      pipeline?.nodes.find((node) => node.subagentType === "planner")
        ?.successRate
    ).toBe(100);
    expect(pipeline?.edges).toEqual([
      { source: "planner", target: "reviewer", weight: 5 },
    ]);

    const pipelineRaws = rawQueries
      .map((sql) => flattenRawSql(sql))
      .filter((raw) => raw.text.includes("WITH agent_rows AS MATERIALIZED"));
    expect(pipelineRaws).toHaveLength(1);
    const pipelineRaw = pipelineRaws[0];
    expect(pipelineRaw?.text).toContain("a.organization_id");
    expect(pipelineRaw?.values).toContain(ORG);
    expect(pipelineRaw?.text.match(/jsonb_array_elements/g)).toHaveLength(1);
    expect(pipelineRaw?.text).toContain(
      "p.external_agent_id = c.parent_external_agent_id"
    );
    expect(pipelineRaw?.text).not.toContain("AS c\n        CROSS JOIN");
  });

  it("falls back to UTC tool-run bucketing when Postgres rejects the requester timezone (FEA-2956)", async () => {
    const { db } = makeFakeDb({
      failTimeZoneToolRuns: true,
      toolRunsByDayRows: [{ day: "2026-06-08", n: 7 }],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      { ...ORG_CTX, timeZone: "America/Ciudad_Juarez" },
      InsightsPeriod.Quarter,
      NOW
    );

    expect(
      result.charts.toolRunsOverTime?.points.find(
        (point) => point.date === "2026-06-08"
      )?.values["tool-runs"]
    ).toBe(7);
  });

  it("omits the frustration trend when the org has not opted in", async () => {
    const { db } = makeFakeDb({
      frustrationEnabled: false,
      frustrationTrendRows: [
        { day: "2026-06-08", total: 40, sessions: 2, orgDayMax: 20 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.charts.frustrationTrend).toBeUndefined();
  });

  it("normalizes the daily frustration mean to 0–100 against the population max when opted in", async () => {
    const { db, wheres } = makeFakeDb({
      frustrationEnabled: true,
      frustrationTrendRows: [
        { day: "2026-06-08", total: 40, sessions: 2, orgDayMax: 20 },
        { day: "2026-06-09", total: 5, sessions: 1, orgDayMax: 5 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const trend = result.charts.frustrationTrend;
    expect(trend).toBeDefined();
    expect(trend?.series[0]?.key).toBe("frustration");
    expect(
      trend?.points.find((point) => point.date === "2026-06-08")?.values
        .frustration
    ).toBe(100);
    expect(
      trend?.points.find((point) => point.date === "2026-06-09")?.values
        .frustration
    ).toBe(25);
    for (const point of trend?.points ?? []) {
      const value = point.values.frustration;
      if (value === null) {
        continue;
      }
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
    expectAllOrgScoped(wheres);
  });

  it("normalizes against the population MAX single-session raw, not the peak day mean", async () => {
    const { db } = makeFakeDb({
      frustrationEnabled: true,
      frustrationTrendRows: [
        { day: "2026-06-08", total: 100, sessions: 2, orgDayMax: 100 },
        { day: "2026-06-09", total: 20, sessions: 1, orgDayMax: 20 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const trend = result.charts.frustrationTrend;
    expect(
      trend?.points.find((point) => point.date === "2026-06-08")?.values
        .frustration
    ).toBe(50);
    expect(
      trend?.points.find((point) => point.date === "2026-06-09")?.values
        .frustration
    ).toBe(20);
  });

  it("omits the frustration trend when opted in but no windowed session carries a raw signal", async () => {
    const { db } = makeFakeDb({
      frustrationEnabled: true,
      frustrationTrendRows: [],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.charts.frustrationTrend).toBeUndefined();
  });

  it("fails open — omits the frustration chart (not a page-wide error) when its query throws", async () => {
    const { db } = makeFakeDb({
      frustrationEnabled: true,
      failFrustrationTrend: true,
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.charts.frustrationTrend).toBeUndefined();
    expect(result.kpis.length).toBeGreaterThan(0);
  });

  it("emits null (a gap) for a day with no scored sessions, not a false calm zero", async () => {
    const { db } = makeFakeDb({
      frustrationEnabled: true,
      frustrationTrendRows: [
        { day: "2026-06-08", total: 40, sessions: 2, orgDayMax: 20 },
      ],
    });
    installDb(db);

    const result = await insightsService.getAgents(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const trend = result.charts.frustrationTrend;
    expect(trend).toBeDefined();
    const scored = trend?.points.find((point) => point.date === "2026-06-08");
    expect(scored?.values.frustration).toBe(100);
    const gapPoints = (trend?.points ?? []).filter(
      (point) => point.date !== "2026-06-08"
    );
    expect(gapPoints.length).toBeGreaterThan(0);
    for (const point of gapPoints) {
      expect(point.values.frustration).toBeNull();
    }
  });
});

describe("me scope", () => {
  it("filters delivery by the current user and omits org-only tiles", async () => {
    const { db, wheres } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    const result = await insightsService.getDelivery(
      ME_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const createdByIds: string[] = [];
    for (const where of wheres) {
      collectKey(where, "createdById", createdByIds);
    }
    expect(createdByIds.every((id) => id === USER)).toBe(true);
    expect(createdByIds.length).toBeGreaterThan(0);

    expect(result.charts.checkStatus).toBeUndefined();
    expect(result.tileAvailability?.["chart:checkStatus"]).toBe(
      InsightsTileAvailabilityState.Unavailable
    );
    expect(result.tileAvailability?.["chart:branchesWithoutPr"]).toBe(
      InsightsTileAvailabilityState.Available
    );
  });

  it("filters sessions by user and omits reviewer/user breakdown tiles", async () => {
    const { db, wheres } = makeFakeDb({ counts: () => 0 });
    installDb(db);

    const result = await insightsService.getUtilization(
      ME_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    const userIds: string[] = [];
    for (const where of wheres) {
      collectKey(where, "createdById", userIds);
    }
    expect(userIds.every((id) => id === USER)).toBe(true);
    expect(userIds.length).toBeGreaterThan(0);
    expect(result.charts.userBreakdown).toBeUndefined();
    expect(result.charts.reviewerLoad).toBeUndefined();
    expect(result.tileAvailability).toMatchObject({
      "kpi:backlog": InsightsTileAvailabilityState.Unavailable,
      "chart:reviewQueue": InsightsTileAvailabilityState.Unavailable,
      "chart:reviewQueue:donut": InsightsTileAvailabilityState.Unavailable,
      "chart:reviewerLoad": InsightsTileAvailabilityState.Unavailable,
    });
  });
});

describe.each(["getDelivery", "getUtilization"] as const)(
  "team scope: %s",
  (method) => {
    const teamKey = method === "getDelivery" ? "branchArtifact" : "artifact";
    const emptyScopeKey =
      method === "getDelivery" ? "branchArtifact" : "artifactId";
    it.each([
      ["filters with teamId", TEAM_CTX, teamKey, true],
      [
        "fails closed without teamId",
        TEAM_CTX_WITHOUT_ID,
        emptyScopeKey,
        false,
      ],
    ] as const)("%s", async (_title, ctx, scopeKey, hasTeam) => {
      const { db, wheres } = makeFakeDb({ counts: () => 0 });
      installDb(db);

      await insightsService[method](ctx, InsightsPeriod.Quarter, NOW);

      const teamIds: string[] = [];
      for (const where of wheres) {
        const scope = hasTeam
          ? (where as Record<string, unknown>)[scopeKey]
          : where;
        collectKey(scope, "teamId", teamIds);
      }
      if (hasTeam) {
        expect(teamIds.length).toBeGreaterThan(0);
        expect(teamIds.every((teamId) => teamId === TEAM)).toBe(true);
        return;
      }
      expect(
        wheres.some((where) =>
          hasEmptyInPredicate((where as Record<string, unknown>)[scopeKey])
        )
      ).toBe(true);
      expect(teamIds).toHaveLength(0);
    });
  }
);

describe("pure helpers", () => {
  it("resolvePeriodRange derives prior + trend windows", () => {
    const range = resolvePeriodRange(InsightsPeriod.Quarter, NOW);
    expect(range.end.toISOString()).toBe("2026-06-09T23:59:59.999Z");
    expect(range.start.toISOString()).toBe("2026-03-12T00:00:00.000Z");
    expect(range.priorStart?.toISOString()).toBe("2025-12-12T00:00:00.000Z");
    expect(range.trendStart).toEqual(range.start);
  });

  it("resolvePeriodRange has no prior window for all-time", () => {
    const range = resolvePeriodRange(InsightsPeriod.All, NOW);
    expect(range.priorStart).toBeNull();
    expect(range.start).toEqual(new Date(0));
    expect(range.trendStart.toISOString()).toBe("2026-03-12T00:00:00.000Z");
  });

  it("median handles even and odd counts and empty input", () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([1, 3])).toBe(2);
    expect(median([3, 1, 2])).toBe(2);
  });

  it("minDate returns the earliest non-null date, or null when none", () => {
    const a = new Date("2025-01-01T00:00:00.000Z");
    const b = new Date("2025-06-01T00:00:00.000Z");
    expect(minDate(b, a, null)).toBe(a);
    expect(minDate(undefined, b)).toBe(b);
    expect(minDate(null, undefined)).toBeNull();
    expect(minDate()).toBeNull();
  });
});

describe("reportDeltaFor — full prior period rule (FEA-2233)", () => {
  const quarter = resolvePeriodRange(InsightsPeriod.Quarter, NOW);
  const all = resolvePeriodRange(InsightsPeriod.All, NOW);
  const priorStart = quarter.priorStart as Date;

  const cases: {
    name: string;
    range: ReturnType<typeof resolvePeriodRange>;
    earliest: Date | null;
    expected: number | null;
  }[] = [
    {
      name: "full prior period (earliest before priorStart) → reports delta",
      range: quarter,
      earliest: new Date(priorStart.getTime() - DAY),
      expected: 20,
    },
    {
      name: "earliest exactly at priorStart → reports delta (inclusive)",
      range: quarter,
      earliest: priorStart,
      expected: 20,
    },
    {
      name: "partial prior period (earliest after priorStart) → suppressed",
      range: quarter,
      earliest: new Date(priorStart.getTime() + DAY),
      expected: null,
    },
    {
      name: "no history (earliest null) → suppressed",
      range: quarter,
      earliest: null,
      expected: null,
    },
    {
      name: "all-time period (priorStart null) → suppressed",
      range: all,
      earliest: new Date(0),
      expected: null,
    },
  ];

  it.each(cases)("$name", ({ range, earliest, expected }) => {
    expect(reportDeltaFor(range, earliest)(12, 10)).toBe(expected);
  });

  it("still suppresses an empty prior window even with full history", () => {
    expect(reportDeltaFor(quarter, new Date(0))(12, 0)).toBeNull();
  });

  it("bucketCountByDay fills gaps and counts in-window dates", () => {
    const start = new Date("2026-06-07T00:00:00.000Z");
    const end = new Date("2026-06-09T00:00:00.000Z");
    const series = bucketCountByDay(
      [
        new Date("2026-06-08T05:00:00.000Z"),
        new Date("2026-06-08T20:00:00.000Z"),
      ],
      start,
      end,
      { key: "merged", label: "Merged" }
    );
    expect(series.points).toHaveLength(3);
    expect(series.points[1]).toEqual({
      date: "2026-06-08",
      values: { merged: 2 },
    });
    expect(series.points[0].values.merged).toBe(0);
  });

  it("bucketCountByDay labels buckets in the caller's timezone (FEA-2745)", () => {
    const start = new Date("2026-06-08T12:00:00.000Z");
    const end = new Date("2026-06-09T12:00:00.000Z");
    const lateNightUtc = [new Date("2026-06-09T02:00:00.000Z")];

    const utc = bucketCountByDay(lateNightUtc, start, end, {
      key: "sessions",
      label: "Sessions",
    });
    expect(utc.points).toEqual([
      { date: "2026-06-08", values: { sessions: 0 } },
      { date: "2026-06-09", values: { sessions: 1 } },
    ]);

    const local = bucketCountByDay(
      lateNightUtc,
      start,
      end,
      { key: "sessions", label: "Sessions" },
      "America/New_York"
    );
    expect(local.points).toEqual([
      { date: "2026-06-08", values: { sessions: 1 } },
      { date: "2026-06-09", values: { sessions: 0 } },
    ]);
  });
});

describe("ISS-11915 branch-population charts", () => {
  const POPULATION: BranchPopulationRow[] = [
    { id: "listed-pr", hasPr: true, checksStatus: ChecksStatus.PASSING },
    { id: "listed-no-pr", hasPr: false, checksStatus: ChecksStatus.FAILING },
    { id: "unlisted", hasPr: true, checksStatus: ChecksStatus.UNKNOWN },
  ];

  function deliveryFor(period: InsightsPeriod) {
    const fake = makeFakeDb({
      branchListPopulationIds: ["listed-pr", "listed-no-pr"],
      counts: (where) => branchPrCountFrom(POPULATION, where) ?? 0,
      checkStatusGroupsFor: (where) => checkStatusGroupsFrom(POPULATION, where),
    });
    installDb(fake.db);
    return {
      fake,
      delivery: insightsService.getDelivery(ORG_CTX, period, NOW),
    };
  }

  it("counts only the Branches list population in both donuts", async () => {
    const { delivery } = deliveryFor(InsightsPeriod.Week);
    const week = await delivery;

    expect(week.charts.checkStatus).toEqual([
      { key: ChecksStatus.PASSING, label: "Passing", value: 1 },
      { key: ChecksStatus.FAILING, label: "Failing", value: 1 },
    ]);
    expect(week.charts.branchesWithoutPr).toEqual([
      { key: "has-pr", label: "Has a pull request", value: 1 },
      { key: "no-pr", label: "No pull request", value: 1 },
    ]);
  });

  it("reads the population over the Branches list window for the period", async () => {
    const week = deliveryFor(InsightsPeriod.Week);
    await week.delivery;
    const all = deliveryFor(InsightsPeriod.All);
    await all.delivery;

    const listWindow = stableUtcListWindow(7, NOW);
    const weekValues = branchCandidateReadValues(week.fake.rawQueries);
    expect(weekValues).toContainEqual(new Date(listWindow.startDate ?? ""));
    expect(weekValues).toContainEqual(new Date(listWindow.endDate ?? ""));
    const allDates = branchCandidateReadValues(all.fake.rawQueries).filter(
      (value) => value instanceof Date && value.getTime() !== NOW.getTime()
    );
    expect(allDates).toEqual([]);
  });
});

function installDb(db: unknown): void {
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );
}
