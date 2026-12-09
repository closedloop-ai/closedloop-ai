import { InsightsScope } from "@repo/api/src/types/insights";
import { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  meshDbState,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { sessionMeshService } from "../service";
import { readSessionMeshInsights } from "./insights";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const NOW = new Date("2026-09-25T12:00:00.000Z");
const DAY_MS = 86_400_000;
const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER = "0199a1b2-0000-7000-8000-000000000002";
const USER_FILTER = "user_id = ?::uuid";
const INDIVIDUAL_NOTE_PREFIX = "Individual-user scope";
const RELEVANCE_OVERLAP_KEYS = [
  "pathOverlap",
  "symbolOverlap",
  "sameBranch",
  "samePullRequest",
  "artifactOverlap",
  "blocksArtifacts",
  "blockedByArtifacts",
];
const UNZONED_TO_CHAR = /to_char\((?!\s*\w+\s+AT TIME ZONE)/;
const CLAIRE_ROW = {
  lookups: 4,
  hits: 2,
  misses: 1,
  refused: 1,
  avoidedModelCalls: 6,
  avoidedInputTokens: 24_000,
  avoidedOutputTokens: 1600,
  pricedCostUsd: 0.5,
  timeSavedMs: 90_000,
  hitsWithoutAuthoringCost: 0,
  unpricedHits: 0,
  published: 2,
  reusedArtifacts: 1,
  announcements: 1,
  delivered: 3,
  acknowledged: 1,
};

let db: MeshDb;

function totals(overrides: Record<string, number | null> = {}) {
  return {
    active: 2,
    eligible: 3,
    attempted: 4,
    delivered: 5,
    acknowledged: 6,
    useful: 1,
    notUseful: 2,
    cantTell: 3,
    conflictsResolved: 1,
    recipientActions: 4,
    routed: 5,
    requestResponseLatencyMs: 1500,
    estimatedTimeSavedMinutes: null,
    estimatedCostSavedUsd: null,
    coordinationOverheadMs: null,
    invalidAttributions: 0,
    ...overrides,
  };
}

const trend = [
  { day: "2026-09-24", published: 1, delivered: 2, acknowledged: 0 },
];

function costRow(overrides: Record<string, number | null> = {}) {
  return {
    roundTrips: 1000,
    pricedRoundTrips: 1000,
    estimatedCostUsd: 430,
    cacheReadTokens: 200_000_000,
    outputTokens: 700_000,
    ...overrides,
  };
}

function densityRow(overrides: Record<string, unknown> = {}) {
  return {
    day: "2026-09-24",
    queued: 100,
    detected: 25,
    surfaced: 20,
    pathCollisions: 18,
    symbolCollisions: 9,
    branchCollisions: 4,
    pullRequestCollisions: 2,
    artifactCollisions: 1,
    blockingCollisions: 0,
    activeAgents: 5,
    ...overrides,
  };
}

function arrangeRows(
  totalRows: unknown[] = [totals()],
  trendRows = trend,
  costRows: unknown[] = [costRow()],
  densityRows: unknown[] = [densityRow()]
) {
  db.$queryRaw
    .mockResolvedValueOnce(totalRows)
    .mockResolvedValueOnce(trendRows)
    .mockResolvedValueOnce(costRows)
    .mockResolvedValueOnce(densityRows)
    .mockResolvedValueOnce([CLAIRE_ROW]);
}

function queries(): Prisma.Sql[] {
  return db.$queryRaw.mock.calls.map((call) => call[0]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("readSessionMeshInsights window", () => {
  it("defaults to the last 30 days ending now in a repeatable-read tx", async () => {
    arrangeRows();

    const report = await readSessionMeshInsights(ORG);

    expect(report.claire).toEqual({
      lookups: 4,
      hits: 2,
      misses: 1,
      refused: 1,
      hitRate: 0.5,
      missRate: 0.25,
      unsafeReuseRate: 0.25,
      published: 2,
      reusedArtifacts: 1,
      reuseRate: 0.5,
      avoidedModelCalls: 6,
      avoidedInputTokens: 24_000,
      avoidedOutputTokens: 1600,
      avoidedCostUsd: 0.5,
      timeSavedMs: 90_000,
      hitsWithoutAuthoringCost: 0,
      unpricedHits: 0,
      coordination: { announcements: 1, delivered: 3, acknowledged: 1 },
    });
    const from = new Date(NOW.getTime() - 30 * DAY_MS);
    expect(report.window).toEqual({
      from: from.toISOString(),
      to: NOW.toISOString(),
    });
    const [totalsQuery, trendQuery] = queries();
    expect(totalsQuery?.values.slice(0, 2)).toEqual([ORG, NOW]);
    expect(totalsQuery?.values).toEqual(expect.arrayContaining([from, NOW]));
    expect(trendQuery?.values).toEqual([
      ORG,
      from,
      NOW,
      ORG,
      from,
      NOW,
      ORG,
      from,
      NOW,
    ]);
    expect(meshDbState.calls).toEqual([
      {
        kind: "tx",
        options: {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        },
      },
      { kind: "plain", options: undefined },
      { kind: "plain", options: undefined },
      { kind: "plain", options: undefined },
    ]);
  });

  it("anchors the default 30-day span to a supplied end", async () => {
    arrangeRows();
    const to = new Date(NOW.getTime() - 2 * DAY_MS);

    const report = await readSessionMeshInsights(ORG, { to });

    expect(report.window).toEqual({
      from: new Date(to.getTime() - 30 * DAY_MS).toISOString(),
      to: to.toISOString(),
    });
  });

  it("uses a supplied start unchanged", async () => {
    arrangeRows();
    const from = new Date(NOW.getTime() - 5 * DAY_MS);

    const report = await readSessionMeshInsights(ORG, { from });

    expect(report.window.from).toBe(from.toISOString());
  });

  it("throws before querying for a window outside retention", async () => {
    await expect(
      readSessionMeshInsights(ORG, {
        from: new Date(NOW.getTime() - 120 * DAY_MS),
      })
    ).rejects.toThrow("Invalid bounded Session Mesh reporting window");
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(meshDbState.calls).toEqual([]);
  });
});

describe("readSessionMeshInsights scope", () => {
  it("filters every aggregate by the selected user", async () => {
    arrangeRows();

    const report = await readSessionMeshInsights(ORG, undefined, USER);

    const [totalsQuery, trendQuery] = queries();
    expect(totalsQuery?.values.filter((value) => value === USER)).toHaveLength(
      5
    );
    expect(trendQuery?.values.filter((value) => value === USER)).toHaveLength(
      3
    );
    for (const filter of [
      "AND user_id = ?::uuid",
      "AND recipient_user_id = ?::uuid",
      "AND request.author_user_id = ?::uuid",
    ]) {
      expect(totalsQuery?.sql).toContain(filter);
    }
    expect(trendQuery?.sql).toContain("AND author_user_id = ?::uuid");
    expect(trendQuery?.sql).toContain("AND recipient_user_id = ?::uuid");
    expect(report.scope).toEqual({ kind: InsightsScope.Me, userId: USER });
    expect(
      report.provenance.notes.some((note) =>
        note.startsWith(INDIVIDUAL_NOTE_PREFIX)
      )
    ).toBe(true);
  });

  it("applies no user filter in organization scope", async () => {
    arrangeRows();

    const report = await readSessionMeshInsights(ORG);

    for (const query of queries()) {
      expect(query.sql).not.toContain(USER_FILTER);
      expect(query.values).toContain(ORG);
    }
    expect(report.scope).toEqual({ kind: InsightsScope.Org });
    expect(report.provenance.notes).toHaveLength(8);
    expect(
      report.provenance.notes.some((note) =>
        note.startsWith(INDIVIDUAL_NOTE_PREFIX)
      )
    ).toBe(false);
  });
});

describe("readSessionMeshInsights totals", () => {
  it("maps the aggregate row and trend into the wire report", async () => {
    arrangeRows();

    const report = await readSessionMeshInsights(ORG);

    expect(report).toMatchObject({
      trend,
      participation: { active: 2, eligible: 3 },
      deliveries: {
        attempted: 4,
        delivered: 5,
        acknowledged: 6,
        useful: 1,
        conflictsResolved: 1,
        judged: 6,
        notUseful: 2,
        cantTell: 3,
        recipientActions: 4,
      },
      requestResponseLatencyMs: 1500,
      estimatedTimeSavedMinutes: null,
      estimatedCostSavedUsd: null,
      coordinationOverheadMs: null,
      provenance: { availability: "measured" },
    });
  });

  it.each([
    [{ estimatedTimeSavedMinutes: 10 }],
    [{ estimatedCostSavedUsd: 2.5 }],
  ])(
    "reports partial availability when a savings estimate exists (%o)",
    async (overrides) => {
      arrangeRows([totals(overrides)]);

      const report = await readSessionMeshInsights(ORG);

      expect(report.provenance.availability).toBe("partial");
    }
  );

  it("refuses to publish totals that contain invalid attributions", async () => {
    arrangeRows([totals({ invalidAttributions: 1 })]);

    await expect(readSessionMeshInsights(ORG)).rejects.toThrow(
      "Invalid persisted Session Mesh attribution"
    );
  });

  it("rejects an aggregate result that is not exactly one row", async () => {
    arrangeRows([]);

    await expect(readSessionMeshInsights(ORG)).rejects.toThrow(
      "expected array to have"
    );
  });
});

describe("sessionMeshService.insights", () => {
  it("delegates to the reader with the same window and user", async () => {
    arrangeRows();
    const from = new Date(NOW.getTime() - 7 * DAY_MS);

    const report = await sessionMeshService.insights(
      ORG,
      { from, to: NOW },
      USER
    );

    expect(report.window).toEqual({
      from: from.toISOString(),
      to: NOW.toISOString(),
    });
    expect(report.scope).toEqual({ kind: InsightsScope.Me, userId: USER });
  });
});

describe("round-trip savings (ISS-11756)", () => {
  it("prices a round-trip from the org's own attributed cost", async () => {
    arrangeRows(undefined, undefined, [
      costRow({ estimatedCostUsd: 430, pricedRoundTrips: 1000 }),
    ]);

    const report = await readSessionMeshInsights(ORG);

    expect(report.savings?.costPerRoundTripUsd).toBeCloseTo(0.43, 10);
  });

  it("multiplies savings over ENGAGED deliveries, not every delivery", async () => {
    arrangeRows([totals({ delivered: 5000, acknowledged: 6 })]);

    const report = await readSessionMeshInsights(ORG);

    expect(report.savings?.engagedDeliveries).toBe(6);
  });

  it("publishes the price even when cost coverage is partial", async () => {
    arrangeRows(undefined, undefined, [
      costRow({
        roundTrips: 1000,
        pricedRoundTrips: 250,
        estimatedCostUsd: 100,
      }),
    ]);

    const report = await readSessionMeshInsights(ORG);

    expect(report.savings?.costPerRoundTripUsd).toBeCloseTo(0.4, 10);
  });

  it("reports an unknown price as null, never as a free round-trip", async () => {
    arrangeRows(undefined, undefined, [
      costRow({ pricedRoundTrips: 0, estimatedCostUsd: null }),
    ]);

    const report = await readSessionMeshInsights(ORG);

    expect(report.savings?.costPerRoundTripUsd).toBeNull();
    expect(report.savings?.median).toBeNull();
  });

  it("reports trips-saved as unknown until its producer exists (ISS-11761)", async () => {
    arrangeRows();

    const report = await readSessionMeshInsights(ORG);

    expect(report.savings?.tripsSaved).toEqual({
      median: null,
      mean: null,
      p90: null,
      observations: 0,
    });
    expect(report.savings?.median).toBeNull();
    expect(report.savings?.mean).toBeNull();
    expect(report.savings?.p90).toBeNull();
  });

  it("scopes the cost read to the organization", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const costQuery = queries()[2];
    expect(costQuery.sql).toContain("agent_session_token_events");
    expect(costQuery.sql).toContain("organization_id = ?::uuid");
  });

  it("filters the cost read by the session's creator in individual scope (ISS-12251 D-4)", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG, undefined, USER);

    const costQuery = queries()[2];
    expect(costQuery.sql).toContain("a.created_by_id = ?::uuid");
    expect(costQuery.sql).not.toContain("assignee_id");
    expect(costQuery.values).toContain(USER);
  });
});

describe("transaction budget (ISS-11812)", () => {
  it("buckets trend days in UTC, matching the window the card states", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const [, trendQuery] = queries();
    expect(trendQuery?.sql).not.toMatch(UNZONED_TO_CHAR);
    expect(trendQuery?.sql).toContain("AT TIME ZONE 'UTC'");
  });

  it("bounds the judged join on the event side", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    expect(queries()[0]?.sql).toContain("event.created_at BETWEEN");
  });

  it("bounds first_replies on the request side, not just the reply side", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const [totalsQuery] = queries();
    expect(totalsQuery?.sql).toContain("request.created_at BETWEEN");
  });

  it("keeps the round-trip cost read out of the repeatable-read transaction", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const kinds = meshDbState.calls.map((call) => call.kind);
    expect(kinds).toEqual(["tx", "plain", "plain", "plain"]);
    expect(kinds.filter((kind) => kind === "tx")).toHaveLength(1);
  });
});

describe("funnel instrumentation (ISS-11812)", () => {
  it("emits the funnel so a stage collapsing is one Datadog query", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    arrangeRows([
      totals({
        delivered: 100,
        routed: 40,
        acknowledged: 10,
        useful: 2,
        notUseful: 1,
        cantTell: 0,
      }),
    ]);

    await readSessionMeshInsights(ORG);

    const emitted = info.mock.calls
      .map(([line]) => line)
      .filter((line): line is string => typeof line === "string")
      .map((line) => JSON.parse(line))
      .find((payload) => payload.event === "session_mesh_funnel");
    expect(emitted).toMatchObject({
      level: "info",
      status: "ok",
      scope: "org",
      delivered: 100,
      routed: 40,
      engaged: 10,
      judged: 3,
    });
    expect(emitted.routedRate).toBeCloseTo(0.4, 10);
    expect(emitted.engagedRate).toBeCloseTo(0.25, 10);
    expect(emitted.judgedRate).toBeCloseTo(0.3, 10);
    info.mockRestore();
  });

  it("reports a stage rate as null, never 0%, when its denominator is empty", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    arrangeRows([
      totals({
        delivered: 0,
        routed: 0,
        acknowledged: 0,
        useful: 0,
        notUseful: 0,
        cantTell: 0,
      }),
    ]);

    await readSessionMeshInsights(ORG);

    const emitted = info.mock.calls
      .map(([line]) => line)
      .filter((line): line is string => typeof line === "string")
      .map((line) => JSON.parse(line))
      .find((payload) => payload.event === "session_mesh_funnel");
    expect(emitted.routedRate).toBeNull();
    expect(emitted.engagedRate).toBeNull();
    info.mockRestore();
  });
});

describe("collision density (ISS-11755)", () => {
  it("derives pairs and per-pair density from the day's active agents", async () => {
    arrangeRows(undefined, undefined, undefined, [
      densityRow({ activeAgents: 5, detected: 25 }),
    ]);

    const report = await readSessionMeshInsights(ORG);

    expect(report.collisionDensity?.[0]).toMatchObject({
      pairs: 10,
      density: 2.5,
    });
  });

  it("reports density as null below two agents, never as zero contention", async () => {
    arrangeRows(undefined, undefined, undefined, [
      densityRow({ activeAgents: 1, detected: 0 }),
    ]);

    const report = await readSessionMeshInsights(ORG);

    expect(report.collisionDensity?.[0]?.density).toBeNull();
    expect(report.collisionDensity?.[0]?.pairs).toBe(0);
  });

  it("counts a collision only where a real path overlap was persisted", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const densityQuery = queries()[3];
    expect(densityQuery?.sql).toContain("relevance->'pathOverlap'");
    expect(densityQuery?.sql).toContain("jsonb_array_length");
    expect(densityQuery?.sql).toContain("AT TIME ZONE 'UTC'");
  });

  it("counts a symbol-only overlap, which ISS-11755 defines as a collision", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    expect(queries()[3]?.sql).toContain("relevance->'symbolOverlap'");
  });

  it("buckets detection on queued_at, not on the surfacing timestamp", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const densityQuery = queries()[3];
    expect(densityQuery?.sql).toContain("to_char(queued_at AT TIME ZONE 'UTC'");
    expect(densityQuery?.sql).toContain("AND queued_at BETWEEN");
    expect(densityQuery?.sql).not.toContain("AND delivered_at BETWEEN");
    expect(densityQuery?.sql).toContain("delivered_at IS NOT NULL");
  });

  it("keeps overlap kinds separate instead of collapsing them into one count", async () => {
    arrangeRows();

    const report = await readSessionMeshInsights(ORG);

    const densityQuery = queries()[3];
    for (const key of RELEVANCE_OVERLAP_KEYS) {
      expect(densityQuery?.values).toContain(key);
    }
    expect(report.collisionDensity?.[0]).toMatchObject({
      pathCollisions: 18,
      symbolCollisions: 9,
      branchCollisions: 4,
      pullRequestCollisions: 2,
      artifactCollisions: 1,
      blockingCollisions: 0,
    });
  });

  it("scopes the density series to the user on individual scope", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG, undefined, USER);

    expect(queries()[3]?.sql).toContain("AND recipient_user_id = ?::uuid");
    expect(queries()[3]?.values).toContain(USER);
  });
});

describe("the funnel's routed stage (ISS-11755)", () => {
  it("counts deliveries that named a subject, not every non-empty relevance", async () => {
    arrangeRows();

    await readSessionMeshInsights(ORG);

    const totalsQuery = queries()[0];
    expect(totalsQuery?.sql).not.toContain("relevance <> '{}'");
    expect(totalsQuery?.sql).toContain("relevance->'symbolOverlap'");
  });
});
