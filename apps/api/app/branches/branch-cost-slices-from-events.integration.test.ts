import { randomUUID } from "node:crypto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  type CostSliceRow,
  HOLDS_EVENTS_SLICE,
} from "@repo/lib/branches/branch-cost-slices";
import { resolveCanonicalBranchMetricWindows } from "@repo/lib/branches/branch-list-metric-projection";
import {
  branchMetricFactWindows,
  branchMetricWindowKey,
} from "@repo/lib/branches/branch-pull-request-metrics";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { sourceRowsTouchedBy } from "@/__tests__/support/branches/branch-analytics-rollup.test-explain";
import {
  autoRollbackTransaction,
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  costSlicesFromEventsSql,
  planSlices,
  type SlicePlan,
} from "./branch-cost-window-metrics";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

const DAY = 86_400_000;
const NOW = new Date("2026-11-03T20:00:00.000Z");
const COHORT_SESSIONS = 510;
const EVENTS_PER_SESSION_DECILES = [2, 3, 4, 7, 11, 14, 18, 27, 72];
const EVENTS_P99 = 2063;
const AGE_BANDS = [
  { share: 12, fromDays: 0, spanDays: 7 },
  { share: 24, fromDays: 7, spanDays: 7 },
  { share: 37, fromDays: 14, spanDays: 46 },
  { share: 27, fromDays: 60, spanDays: 150 },
];
const OTHER_SESSIONS = COHORT_SESSIONS / 3;
const PROD_DISTINCT_PER_COHORT_SESSION = 4614 / 5100;
const PERIODS = ["7", "30", "90", "all"] as const;

type Corpus = {
  sessions: { ids: string[]; shares: number[] };
};

describeIfDb("costSlicesFromEventsSql (ISS-13649)", () => {
  afterAll(() =>
    withDb((db) => db.$executeRaw`ANALYZE agent_session_token_events`)
  );

  it("returns the rows the pre-ISS-13649 join returned, for every period", async () => {
    const corpus = await seedCorpus();

    for (const period of PERIODS) {
      const plan = planFor(period);
      const [probed, joined] = await withDb((db) =>
        Promise.all([
          db.$queryRaw<CostSliceRow[]>(
            costSlicesFromEventsSql(corpus.sessions, plan)
          ),
          db.$queryRaw<CostSliceRow[]>(
            preIss13649JoinSql(corpus.sessions, plan)
          ),
        ])
      );

      const expected = bySlice(joined);
      expect(
        expected.filter((row) => row.slice !== HOLDS_EVENTS_SLICE).length,
        `${period}: a period that cuts no slice makes this vacuous`
      ).toBeGreaterThan(0);
      expect(
        expected.some((row) => row.unusable > 0),
        period
      ).toBe(true);
      const actual = bySlice(probed);
      expect(
        actual.map(({ spend: _, ...counts }) => counts),
        period
      ).toEqual(expected.map(({ spend: _, ...counts }) => counts));
      actual.forEach((row, index) => {
        expect(row.spend, `${period} slice ${row.slice}`).toBeCloseTo(
          expected[index]?.spend ?? Number.NaN,
          9
        );
      });
    }
  });

  it("reads only the cohort's in-window events under prod's planner statistics", async () => {
    const corpus = await seedCorpus();
    const plan = planFor("7");
    const inWindow = await withDb(async (db) => {
      const [row] = await db.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS count FROM agent_session_token_events
        WHERE agent_session_id = ANY(${corpus.sessions.ids}::uuid[])
          AND event_created_at >= ${plan.boundaries[0]}::timestamp
          AND event_created_at < ${plan.boundaries.at(-1)}::timestamp`);
      return row?.count ?? 0;
    });

    const touched = await rowsTouchedUnderProdStatistics(corpus.sessions, plan);

    const sessions = corpus.sessions.ids.length;
    const bound = {
      lower: inWindow - sessions / 2,
      upper: inWindow + sessions * 1.5,
    };
    expect(touched.joined).toBeGreaterThan(bound.upper);
    expect(touched.probed).toBeGreaterThanOrEqual(bound.lower);
    expect(touched.probed).toBeLessThanOrEqual(bound.upper);
  });

  it("answers a cohort that holds no events without reading the table", async () => {
    await seedCorpus();
    const ids = await seedSessions(
      await committedOrganizations.create(),
      COHORT_SESSIONS
    );
    const sessions = { ids, shares: ids.map(() => 1) };
    const plan = planFor("7");

    const rows = await withDb((db) =>
      db.$queryRaw<CostSliceRow[]>(costSlicesFromEventsSql(sessions, plan))
    );
    const touched = await rowsTouchedUnderProdStatistics(sessions, plan);

    expect(bySlice(rows)).toEqual([
      { slice: HOLDS_EVENTS_SLICE, spend: 0, included: 0, unusable: 0 },
    ]);
    expect(touched.joined).toBeGreaterThan(0);
    expect(touched.probed).toBe(0);
  });
});

function rowsTouchedUnderProdStatistics(
  sessions: Corpus["sessions"],
  plan: SlicePlan
) {
  return autoRollbackTransaction(() =>
    withDb(async (db) => {
      const distinct = Math.round(
        COHORT_SESSIONS * PROD_DISTINCT_PER_COHORT_SESSION
      );
      await db.$executeRawUnsafe(
        `ALTER TABLE agent_session_token_events ALTER COLUMN agent_session_id SET (n_distinct = ${distinct})`
      );
      await db.$executeRaw`ANALYZE agent_session_token_events`;
      const explain = async (statement: Prisma.Sql) =>
        sourceRowsTouchedBy(
          await db.$queryRaw(
            Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`
          )
        );
      return {
        probed: await explain(costSlicesFromEventsSql(sessions, plan)),
        joined: await explain(preIss13649JoinSql(sessions, plan)),
      };
    })
  );
}

function preIss13649JoinSql(
  sessions: Corpus["sessions"],
  plan: SlicePlan
): Prisma.Sql {
  const edges = [...plan.boundaries];
  const lowerBound = plan.unboundedBelow
    ? Prisma.sql`TRUE`
    : Prisma.sql`event.event_created_at >= ${edges[0] ?? "-infinity"}::timestamp`;
  return Prisma.sql`
    WITH session_shares AS MATERIALIZED (
      SELECT unnest(${sessions.ids}::uuid[]) AS session_id,
        unnest(${sessions.shares}::float8[]) AS share
    ),
    per_session AS (
      SELECT
        session_shares.share,
        usable.slice,
        SUM(event.estimated_cost::float8) FILTER (WHERE usable.ok) AS spend,
        COUNT(*) FILTER (WHERE usable.ok) AS included,
        COUNT(*) FILTER (WHERE NOT usable.ok) AS unusable
      FROM session_shares
      INNER JOIN agent_session_token_events event
        ON event.agent_session_id = session_shares.session_id
        AND ${lowerBound}
        AND event.event_created_at < ${edges.at(-1) ?? "infinity"}::timestamp
      CROSS JOIN LATERAL (
        SELECT COALESCE(event.estimated_cost >= 0, FALSE) AS ok,
        width_bucket(event.event_created_at, ${edges}::timestamp[]) AS slice
      ) usable
      GROUP BY session_shares.session_id, session_shares.share, usable.slice
    )
    SELECT slice::int, SUM(share * spend) AS spend,
      SUM(included)::int AS included, SUM(unusable)::int AS unusable
    FROM per_session
    GROUP BY slice
    UNION ALL
    SELECT ${HOLDS_EVENTS_SLICE}, 0::float8,
      (EXISTS (
        SELECT 1 FROM session_shares
        INNER JOIN agent_session_token_events held
          ON held.agent_session_id = session_shares.session_id
      ))::int, 0`;
}

function planFor(period: (typeof PERIODS)[number]): SlicePlan {
  const query =
    period === "all"
      ? {}
      : {
          startDate: new Date(NOW.getTime() - Number(period) * DAY),
          endDate: NOW,
        };
  return planSlices(
    branchMetricFactWindows(
      resolveCanonicalBranchMetricWindows({ ...query, now: NOW })
    ).map((window) => ({ key: branchMetricWindowKey(window), ...window }))
  );
}

function bySlice(rows: readonly CostSliceRow[]) {
  return rows
    .map((row) => ({
      slice: Number(row.slice),
      spend: Number(row.spend ?? 0),
      included: Number(row.included),
      unusable: Number(row.unusable),
    }))
    .sort((left, right) => left.slice - right.slice);
}

async function seedCorpus(): Promise<Corpus> {
  const cohortOrganizationId = await committedOrganizations.create();
  const otherOrganizationId = await committedOrganizations.create();
  const cohort = await seedSessions(cohortOrganizationId, COHORT_SESSIONS);
  const other = await seedSessions(otherOrganizationId, OTHER_SESSIONS);
  const specs = [...cohort, ...other].map((id, index) => ({
    id,
    ...sessionShape(index % COHORT_SESSIONS),
  }));
  await withDb(
    (db) => db.$executeRaw`
      INSERT INTO agent_session_token_events
        (id, agent_session_id, external_event_id, model, estimated_cost, event_created_at)
      SELECT gen_random_uuid(), spec.id, 'cost-slice-' || spec.ord || '-' || g.n, 'claude',
        CASE
          WHEN (spec.ord + g.n) % 50 = 0 THEN NULL
          WHEN (spec.ord + g.n) % 97 = 0 THEN -1
          ELSE ((spec.ord * 7919 + g.n * 104729) % 5000) / 100000.0
        END,
        ${NOW}::timestamp
          - make_interval(days => spec.age)
          + make_interval(secs => g.n * spec.span * 86400.0 / spec.events)
      FROM unnest(
        ${specs.map((spec) => spec.id)}::uuid[],
        ${specs.map((spec) => spec.events)}::int[],
        ${specs.map((spec) => spec.ageDays)}::int[],
        ${specs.map((spec) => spec.spanDays)}::int[]
      ) WITH ORDINALITY AS spec(id, events, age, span, ord)
      CROSS JOIN LATERAL generate_series(0, spec.events - 1) AS g(n)
      ORDER BY 6, 2`
  );
  return {
    sessions: {
      ids: cohort,
      shares: cohort.map((_, index) => 1 / (1 + (index % 4))),
    },
  };
}

function sessionShape(ordinal: number) {
  const events =
    ordinal % 100 === 99
      ? EVENTS_P99
      : (EVENTS_PER_SESSION_DECILES[
          ordinal % EVENTS_PER_SESSION_DECILES.length
        ] ?? 1);
  const percentile = (ordinal * 37) % 100;
  let below = 0;
  const band =
    AGE_BANDS.find((candidate) => {
      below += candidate.share;
      return percentile < below;
    }) ?? AGE_BANDS[0];
  const ageDays =
    (band?.fromDays ?? 0) + ((ordinal * 13) % (band?.spanDays ?? 1)) + 1;
  return { events, ageDays, spanDays: ordinal % 10 === 9 ? 2 : 1 };
}

async function seedSessions(
  organizationId: string,
  count: number
): Promise<string[]> {
  const user = await createTestUser(organizationId);
  const ids = Array.from({ length: count }, () => randomUUID());
  await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: "m",
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.artifact.createMany({
      data: ids.map((id, index) => ({
        id,
        organizationId,
        type: ArtifactType.SESSION,
        name: `cost-slice-session-${index}`,
        status: SESSION_STATUS.INACTIVE,
      })),
    });
    await db.sessionDetail.createMany({
      data: ids.map((id) => ({
        organizationId,
        artifactId: id,
        computeTargetId: computeTarget.id,
        externalSessionId: `cost-slice-${id}`,
        harness: "claude",
        sessionStartedAt: NOW,
        sessionUpdatedAt: NOW,
        lastActivityAt: NOW,
      })),
    });
  });
  return ids;
}
