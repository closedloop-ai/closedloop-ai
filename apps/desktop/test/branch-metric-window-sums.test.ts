import assert from "node:assert/strict";
import { BranchStatus } from "@repo/api/src/types/branch.js";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import {
  expectedSpanSumParity,
  SPAN_SUM_PARITY_EVENTS,
  SPAN_SUM_PARITY_SPANS,
  SPAN_SUM_PARITY_T0,
  spanSumParityGrain,
} from "@repo/lib/branches/__tests__/span-sum-parity-fixture";
import {
  attributeBranchSessionActivity,
  microCentsToUsd,
  usdToMicroCents,
} from "@repo/lib/branches/activity-attribution";
import { costFactsFromContributions } from "@repo/lib/branches/branch-cost-facts-from-contributions";
import {
  projectCanonicalBranchListMetrics,
  resolveCanonicalBranchMetricWindows,
} from "@repo/lib/branches/branch-list-metric-projection";
import { branchMetricFactWindows } from "@repo/lib/branches/branch-pull-request-metrics";
import { describe, test, vi } from "vitest";
import { groupSpendEvents } from "../src/main/branch/branch-canonical-metric-projection.js";
import {
  OUTSIDE_PROVENANCE_MODEL,
  readCanonicalBranchMetricEventRows,
} from "../src/main/branch/branch-metric-event-read.js";
import {
  branchUsageRowFromTokenRow,
  sumStoredBranchCost,
} from "../src/main/branch/branch-usage-projection.js";
import { filterEventRowsByEventWindow } from "../src/main/branch/shared-branches-window.js";
import type { BranchActivitySegmentRow } from "../src/main/database/branch-analytics-phase-evidence.js";
import {
  type BranchUsageTokenRow,
  readBranchUsageEventRows,
} from "../src/main/database/branch-reads.js";
import type { SharedBranchesQuery } from "../src/shared/shared-branches-contract.js";
import { seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";
import {
  type BranchAnalyticsProjectionFixture,
  projectWithMetricRead,
  projectWithRows,
} from "./helpers/branch-analytics-projection.js";

vi.mock(
  "../src/main/branch/shared-branches-default-eligibility.js",
  async (importOriginal) =>
    (
      await import("./helpers/complete-eligibility-snapshot.js")
    ).withCompleteEligibility(await importOriginal())
);

describe("Branch metric event read sums in-window events in SQL", () => {
  test("returns one row per segment and cost class, however many events it covers", async () => {
    await withLinkedSession(async (db) => {
      await insertSegment(db, "segment-1", SESSION, 0, DAY_MS);
      for (let index = 0; index < EVENT_VOLUME; index += 1) {
        await insertEvent(db, SESSION, instant(index * 1000), {
          cost: 0.001,
          input: 1,
        });
      }

      const read = await readCanonicalBranchMetricEventRows(
        db,
        {},
        new Date(SPAN_SUM_PARITY_T0 + DAY_MS)
      );

      assert.equal(read.rows.length, 1);
      assert.equal(read.rows[0]?.costMicroCents, EVENT_VOLUME * 1000);
      assert.equal(read.rows[0]?.inputTokens, EVENT_VOLUME);
    });
  });

  test("tiles the shared span-sum fixture exactly as the per-event kernel does", async () => {
    await withLinkedSession(async (db) => {
      for (const [index, span] of SPAN_SUM_PARITY_SPANS.entries()) {
        await insertSegment(
          db,
          `segment-${index}`,
          SESSION,
          span.startMs,
          span.endMs,
          span.phase
        );
      }
      for (const event of SPAN_SUM_PARITY_EVENTS) {
        await insertEvent(db, SESSION, instant(event.tMs), {
          cost: event.costUsd === null ? null : Number(event.costUsd),
          input: event.inputTokens,
        });
      }

      const read = await readCanonicalBranchMetricEventRows(
        db,
        {},
        new Date(SPAN_SUM_PARITY_T0 + DAY_MS)
      );
      const spans = read.activitySegments.filter(
        (segment) => segment.sessionId === SESSION
      );
      const events = groupSpendEvents(read.rows).bySession.get(SESSION) ?? [];

      assert.deepEqual(
        spanSumParityGrain(attributeBranchSessionActivity(spans, events)),
        expectedSpanSumParity(1)
      );
    });
  });

  for (const request of [
    { name: "30d", startDate: instant(-30 * DAY_MS), endDate: instant(0) },
    { name: "All" },
  ]) {
    test(`${request.name} projects every analytics number the per-event rows did`, async () => {
      await withEdgeFixture(request, async (fixture) => {
        const baseline = await projectWithRows(
          fixture,
          await readBranchUsageEventRows(fixture.db.prisma)
        );
        const summed = await projectWithMetricRead(
          fixture,
          await readCanonicalBranchMetricEventRows(
            fixture.db,
            fixture.request,
            fixture.boundary
          )
        );
        assert.deepEqual(summed, baseline);

        const perEventRows = await readBranchUsageEventRows(fixture.db.prisma);
        const summedRead = await readCanonicalBranchMetricEventRows(
          fixture.db,
          fixture.request,
          fixture.boundary
        );
        const summedTotal = windowedSpendTotal(
          summedRead.rows,
          fixture.request
        );
        const perEventTotal = windowedSpendTotal(perEventRows, fixture.request);
        assert.ok(
          sameSumUpToOrder(summedTotal, perEventTotal),
          `${summedTotal} differs from ${perEventTotal} by more than summation order explains`
        );
        assert.deepEqual(
          tilingBySession(summedRead.rows, summedRead.activitySegments),
          tilingBySession(perEventRows, summedRead.activitySegments)
        );
        assert.deepEqual(
          contributionSpend(summedRead.rows, summedRead, fixture),
          contributionSpend(perEventRows, summedRead, fixture)
        );
      });
    });
  }

  test("keeps an unpriced span and window null, and a sub-micro-cent span priced at zero", async () => {
    await withLinkedSession(async (db) => {
      await insertSegment(db, "segment-unpriced", SESSION, -DAY_MS, -HOUR_MS);
      await insertSegment(db, "segment-sub-micro", SESSION, -HOUR_MS, DAY_MS);
      for (let index = 0; index < 3; index += 1) {
        await insertEvent(db, SESSION, instant(-2 * HOUR_MS + index), {
          cost: null,
          input: 1,
        });
        await insertEvent(db, SESSION, instant(index), {
          cost: 0.000_000_4,
          input: 1,
        });
      }
      const request = {
        startDate: instant(-3 * HOUR_MS),
        endDate: instant(-HOUR_MS),
      };

      const perEventRows = await readBranchUsageEventRows(db.prisma);
      const boundary = new Date(instant(DAY_MS));
      const windowed = await readCanonicalBranchMetricEventRows(
        db,
        request,
        boundary
      );
      assert.equal(windowedSpendTotal(windowed.rows, request), null);
      assert.equal(windowedSpendTotal(perEventRows, request), null);

      const read = await readCanonicalBranchMetricEventRows(db, {}, boundary);
      assert.ok(
        read.rows.every((row) => row.model !== OUTSIDE_PROVENANCE_MODEL),
        "every event must reach the in-window sums"
      );
      const tiling = tilingBySession(read.rows, read.activitySegments);
      assert.deepEqual(
        tiling,
        tilingBySession(perEventRows, read.activitySegments)
      );
      assert.deepEqual(
        tiling.tilings[0]?.map((segment) => segment.costUsd),
        [null, 0]
      );
    });
  });

  test("keeps a token total past int64 instead of failing the statement", async () => {
    await withLinkedSession(async (db) => {
      await insertSegment(db, "segment-1", SESSION, -DAY_MS, DAY_MS);
      await db.run(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < $3)
         INSERT INTO token_events
           (session_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cost_usd_estimated)
         SELECT $1, 'm1', $2, $4, i, 0, 0, 0.5 FROM n`,
        SESSION,
        instant(-500),
        OVERFLOWING_EVENT_COUNT,
        Number.MAX_SAFE_INTEGER
      );

      const read = await readCanonicalBranchMetricEventRows(
        db,
        {},
        new Date(instant(0))
      );

      const summed = read.rows.find(
        (row) => row.costMicroCents === OVERFLOWING_EVENT_COUNT * 500_000
      );
      assert.ok(summed);
      assert.equal(summed.tokenCountsInvalid, undefined);
      assert.equal(
        summed.inputTokens,
        OVERFLOWING_EVENT_COUNT * Number.MAX_SAFE_INTEGER
      );
    });
  });

  test("carries an infinite cost into the spend total the per-event rows did", async () => {
    await withLinkedSession(async (db) => {
      await insertSegment(db, "segment-1", SESSION, -DAY_MS, DAY_MS);
      await insertEvent(db, SESSION, instant(-1000), { cost: 1, input: 1 });
      await db.run(
        `INSERT INTO token_events
           (session_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens, cost_usd_estimated)
         VALUES ($1, 'm1', $2, 1, 0, 0, 0, 9e999)`,
        SESSION,
        instant(-500)
      );
      const fixture = {
        db,
        request: { startDate: instant(-7 * DAY_MS), endDate: instant(0) },
        boundary: new Date(instant(0)),
      };

      const baseline = await projectWithRows(
        fixture,
        await readBranchUsageEventRows(db.prisma)
      );
      const summed = await projectWithMetricRead(
        fixture,
        await readCanonicalBranchMetricEventRows(
          db,
          fixture.request,
          fixture.boundary
        )
      );
      assert.deepEqual(summed, baseline);
    });
  });
});

function windowedSpendTotal(
  rows: BranchUsageTokenRow[],
  request: SharedBranchesQuery
): number | null {
  return sumStoredBranchCost(
    filterEventRowsByEventWindow(rows, request).map(branchUsageRowFromTokenRow)
  );
}

function tilingBySession(
  rows: BranchUsageTokenRow[],
  segments: readonly BranchActivitySegmentRow[]
) {
  const { bySession, malformedSessionIds } = groupSpendEvents(rows);
  return {
    malformedSessionIds: [...malformedSessionIds].sort(),
    tilings: [SESSION, UNSEGMENTED_SESSION].map((sessionId) =>
      spanSumParityGrain(
        attributeBranchSessionActivity(
          segments.filter((segment) => segment.sessionId === sessionId),
          bySession.get(sessionId) ?? []
        )
      )
    ),
  };
}

function contributionSpend(
  rows: BranchUsageTokenRow[],
  read: Awaited<ReturnType<typeof readCanonicalBranchMetricEventRows>>,
  fixture: BranchAnalyticsProjectionFixture
) {
  const { bySession } = groupSpendEvents(rows);
  const costContributions = [SESSION, UNSEGMENTED_SESSION].flatMap(
    (sessionId) =>
      attributeBranchSessionActivity(
        read.activitySegments.filter(
          (segment) => segment.sessionId === sessionId
        ),
        bySession.get(sessionId) ?? []
      ).flatMap((segment) =>
        (segment.costEvents ?? []).map((event) => ({
          sourceEventId: event.sourceEventId,
          branchId: "branch-1",
          sessionId,
          occurredAt: new Date(event.occurredAtMs).toISOString(),
          costUsd: microCentsToUsd(usdToMicroCents(event.costUsd)),
          qualifyingBranchCount: 1,
        }))
      )
  );
  return projectCanonicalBranchListMetrics({
    branches: [
      { id: "branch-1", status: BranchStatus.Open, lastActivityAt: null },
    ],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    lastActiveCoverageComplete: false,
    costContributions,
    costCompleteBranchIds: ["branch-1"],
    aiSpendFacts: costFactsFromContributions(
      costContributions,
      branchMetricFactWindows(
        resolveCanonicalBranchMetricWindows({
          startDate: fixture.request.startDate,
          endDate: fixture.request.endDate,
          now: fixture.boundary,
        })
      )
    ),
    startDate: fixture.request.startDate,
    endDate: fixture.request.endDate,
    now: fixture.boundary,
  }).aiSpendUsd;
}

function sameSumUpToOrder(
  actual: number | null,
  expected: number | null
): boolean {
  if (actual === null || expected === null) {
    return actual === expected;
  }
  return Math.abs(actual - expected) <= Number.EPSILON * 8 * Math.abs(expected);
}

async function withEdgeFixture(
  request: { startDate?: string; endDate?: string },
  run: (fixture: BranchAnalyticsProjectionFixture) => Promise<void>
): Promise<void> {
  await withLinkedSession(async (db, seed, artifactId) => {
    await seed.session(UNSEGMENTED_SESSION);
    await seed.link({
      session: UNSEGMENTED_SESSION,
      artifactId,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
      observedAt: "2026-01-01T00:00:00.000Z",
    });
    await insertSegment(
      db,
      "segment-early",
      SESSION,
      -60 * DAY_MS,
      -20 * DAY_MS
    );
    await insertSegment(db, "segment-late", SESSION, -20 * DAY_MS, DAY_MS);

    for (let hour = -40 * 24; hour < 24; hour += 13) {
      await insertEvent(db, SESSION, instant(hour * HOUR_MS), {
        cost: 0.25,
        input: 2,
      });
    }
    await insertEvent(db, SESSION, instant(-30 * DAY_MS), {
      cost: 0.5,
      input: 1,
    });
    await insertEvent(db, SESSION, instant(0), { cost: 0.5, input: 1 });
    await insertEvent(db, SESSION, instant(-DAY_MS), { cost: null, input: 4 });
    await insertEvent(db, SESSION, instant(-DAY_MS + 1), { cost: 0, input: 4 });
    await insertEvent(db, SESSION, instant(-DAY_MS + 2), {
      cost: 0.000_000_4,
      input: 1,
    });
    await insertEvent(db, SESSION, instant(-DAY_MS + 3), {
      cost: 0.000_000_4,
      input: 1,
    });
    await insertEvent(db, SESSION, instant(-DAY_MS + 4), {
      cost: -0.125,
      input: 1,
    });
    await insertEvent(db, SESSION, instant(-DAY_MS + 5), {
      cost: 0.125,
      input: -1,
    });
    for (let copy = 0; copy < 2; copy += 1) {
      await insertEvent(db, SESSION, instant(-2 * DAY_MS), {
        cost: 1.5,
        input: 3,
      });
    }
    await insertEvent(db, SESSION, "2026-05-25T10:00:00.000+02:00", {
      cost: 0.75,
      input: 1,
    });
    await insertEvent(db, SESSION, "not-a-timestamp", { cost: 5, input: 1 });
    await insertEvent(db, SESSION, instant(-DAY_MS + 6), {
      cost: "",
      input: 2,
    });
    await insertEvent(db, SESSION, instant(-DAY_MS + 7), {
      cost: "0x10",
      input: 2,
    });
    await insertEvent(db, UNSEGMENTED_SESSION, instant(-3 * DAY_MS), {
      cost: 2,
      input: 7,
    });

    await run({ db, request, boundary: new Date(instant(0)) });
  });
}

async function withLinkedSession(
  run: (
    db: BranchAnalyticsProjectionFixture["db"],
    seed: ReturnType<typeof seeder>,
    artifactId: string
  ) => Promise<void>
): Promise<void> {
  await withAcDb(async (db) => {
    const seed = seeder(db);
    const artifactId = await seed.branch({ branch: "feature/x" });
    await seed.session(SESSION);
    await seed.link({
      session: SESSION,
      artifactId,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
      observedAt: "2026-01-01T00:00:00.000Z",
    });
    await seed.tokens(SESSION, 100);
    await run(db, seed, artifactId);
  });
}

async function insertSegment(
  db: BranchAnalyticsProjectionFixture["db"],
  id: string,
  sessionId: string,
  startOffsetMs: number,
  endOffsetMs: number,
  phase = "implement"
): Promise<void> {
  await db.run(
    `INSERT INTO session_activity_segments
       (id, session_id, phase, start_ms, end_ms, confidence,
        evidence_layers, version, observed_at)
     VALUES ($1, $2, $3, $4, $5, 1, '[]', 1, $6)`,
    id,
    sessionId,
    phase,
    SPAN_SUM_PARITY_T0 + startOffsetMs,
    SPAN_SUM_PARITY_T0 + endOffsetMs,
    instant(0)
  );
}

async function insertEvent(
  db: BranchAnalyticsProjectionFixture["db"],
  sessionId: string,
  createdAt: string,
  values: { cost: number | string | null; input: number }
): Promise<void> {
  await db.run(
    `INSERT INTO token_events
       (session_id, model, created_at, input_tokens, output_tokens,
        cache_read_tokens, cache_write_tokens, cost_usd_estimated)
     VALUES ($1, 'm1', $2, $3, 0, 0, 0, $4)`,
    sessionId,
    createdAt,
    values.input,
    values.cost
  );
}

function instant(offsetMs: number): string {
  return new Date(SPAN_SUM_PARITY_T0 + offsetMs).toISOString();
}

const SESSION = "session-1";
const UNSEGMENTED_SESSION = "session-unsegmented";
const EVENT_VOLUME = 500;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const OVERFLOWING_EVENT_COUNT = 1100;
