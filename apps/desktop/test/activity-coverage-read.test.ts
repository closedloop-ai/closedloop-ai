import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AutonomyBand } from "@repo/api/src/types/session-activity-metrics";
import { test } from "vitest";
import {
  type ActivityCoverageRawRead,
  activityCoverageRawRead,
  foldCohortGroups,
  getActivityCoverage,
  readActivityCoverageOrUnknown,
} from "../src/main/database/activity-coverage-read.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  ATTRIBUTION_METRIC_VERSION,
  CohortAxis,
  LengthBand,
  MIN_COHORT_CELL_SESSIONS,
  UNKNOWN_HARNESS_KEY,
} from "../src/main/telemetry/attribution-metrics.js";

const NOW = "2026-07-01T12:00:00.000Z";

const MISSING_TABLE_RE = /no such table: session_activity_metrics/;

const close = 1e-9;
function approx(a: number, b: number): boolean {
  return Math.abs(a - b) <= close;
}

type GroupRow = Parameters<typeof foldCohortGroups>[0][number];

function group(overrides: Partial<GroupRow>): GroupRow {
  return {
    harness: "claude_code",
    autonomy_band: AutonomyBand.HumanSteered,
    closedloop_user: 1,
    length_band: LengthBand.Short,
    formula_offset: 0,
    covered_spend_usd: 0,
    total_spend_usd: 0,
    spend_low_conf_usd: 0,
    spend_medium_conf_usd: 0,
    spend_high_conf_usd: 0,
    session_count: 1,
    ...overrides,
  };
}

function axis(
  result: ReturnType<typeof foldCohortGroups>,
  wanted: string
): ReturnType<typeof foldCohortGroups>["axes"][number] {
  const found = result.axes.find((a) => a.axis === wanted);
  if (!found) {
    throw new Error(`axis ${wanted} must be present`);
  }
  return found;
}

function bucket(
  result: ReturnType<typeof foldCohortGroups>,
  wantedAxis: string,
  wantedBucket: string
) {
  const found = axis(result, wantedAxis).buckets.find(
    (b) => b.bucket === wantedBucket
  );
  if (!found) {
    throw new Error(`bucket ${wantedAxis}/${wantedBucket} must be present`);
  }
  return found.cell;
}

test("ISS-6758: coverage is re-aggregated per axis as SUM(covered)/SUM(total)", () => {
  const result = foldCohortGroups([
    group({
      harness: "claude_code",
      autonomy_band: AutonomyBand.HumanSteered,
      covered_spend_usd: 3,
      total_spend_usd: 4,
      session_count: 1,
    }),
    group({
      harness: "claude_code",
      autonomy_band: AutonomyBand.Mixed,
      covered_spend_usd: 2,
      total_spend_usd: 2,
      session_count: 1,
    }),
    group({
      harness: "codex",
      autonomy_band: AutonomyBand.Agentic,
      closedloop_user: 0,
      length_band: LengthBand.Long,
      covered_spend_usd: 0,
      total_spend_usd: 5,
      session_count: 1,
    }),
  ]);

  const cc = bucket(result, CohortAxis.Harness, "claude_code");
  const cx = bucket(result, CohortAxis.Harness, "codex");
  assert.ok(approx(cc.coverage, 5 / 6));
  assert.ok(approx(cx.coverage, 0));
  assert.equal(cc.sessionCount, 2);
  assert.equal(cx.sessionCount, 1);

  assert.ok(approx(result.overall.coverage, 5 / 11));
  assert.equal(result.overall.sessionCount, 3);
  for (const oneAxis of result.axes) {
    const sessions = oneAxis.buckets.reduce(
      (sum, b) => sum + b.cell.sessionCount,
      0
    );
    const total = oneAxis.buckets.reduce(
      (sum, b) => sum + b.cell.totalSpendUsd,
      0
    );
    assert.equal(sessions, result.overall.sessionCount, oneAxis.axis);
    assert.ok(approx(total, result.overall.totalSpendUsd), oneAxis.axis);
  }
});

test("ISS-6758: bucket keys come from the metric module, not from SQL", () => {
  const result = foldCohortGroups([
    group({ harness: null, closedloop_user: 0 }),
    group({ harness: "codex", closedloop_user: 1 }),
  ]);

  assert.ok(
    axis(result, CohortAxis.Harness).buckets.some(
      (b) => b.bucket === UNKNOWN_HARNESS_KEY
    )
  );
  assert.deepEqual(
    axis(result, CohortAxis.ClosedloopUser).buckets.map((b) => b.bucket),
    ["closedloop", "external"]
  );
  assert.deepEqual(
    axis(result, CohortAxis.Harness).buckets.map((b) => b.bucket),
    ["codex", UNKNOWN_HARNESS_KEY]
  );
});

test("ISS-6758: the ordinal axes render in band order, not alphabetically", () => {
  const result = foldCohortGroups([
    group({
      autonomy_band: AutonomyBand.Agentic,
      length_band: LengthBand.Long,
    }),
    group({
      autonomy_band: AutonomyBand.Mixed,
      length_band: LengthBand.Medium,
    }),
    group({
      autonomy_band: AutonomyBand.HumanSteered,
      length_band: LengthBand.Short,
    }),
  ]);

  assert.deepEqual(
    axis(result, CohortAxis.AutonomyBand).buckets.map((b) => b.bucket),
    [AutonomyBand.HumanSteered, AutonomyBand.Mixed, AutonomyBand.Agentic]
  );
  assert.deepEqual(
    axis(result, CohortAxis.LengthBand).buckets.map((b) => b.bucket),
    [LengthBand.Short, LengthBand.Medium, LengthBand.Long]
  );
});

test("ISS-6758: a band the taxonomy no longer declares sorts after the declared ones", () => {
  const result = foldCohortGroups([
    group({ autonomy_band: AutonomyBand.Agentic }),
    group({ autonomy_band: "retired_band" }),
    group({ autonomy_band: AutonomyBand.HumanSteered }),
  ]);
  assert.deepEqual(
    axis(result, CohortAxis.AutonomyBand).buckets.map((b) => b.bucket),
    [AutonomyBand.HumanSteered, AutonomyBand.Agentic, "retired_band"]
  );
});

test("ISS-6758: a thin cell is flagged low-sample, not hidden or zeroed", () => {
  const thin = MIN_COHORT_CELL_SESSIONS - 1;
  const result = foldCohortGroups([
    group({
      harness: "cursor",
      covered_spend_usd: 1,
      total_spend_usd: 2,
      session_count: thin,
    }),
    group({
      harness: "claude_code",
      covered_spend_usd: 1,
      total_spend_usd: 2,
      session_count: MIN_COHORT_CELL_SESSIONS,
    }),
  ]);

  const cursor = bucket(result, CohortAxis.Harness, "cursor");
  assert.equal(cursor.lowSample, true);
  assert.ok(approx(cursor.coverage, 0.5));
  assert.ok(approx(cursor.totalSpendUsd, 2));
  assert.equal(
    bucket(result, CohortAxis.Harness, "claude_code").lowSample,
    false
  );
});

test("ISS-6758: an empty table yields a defined zero, and every axis is present", () => {
  const result = foldCohortGroups([]);
  assert.equal(result.overall.sessionCount, 0);
  assert.equal(result.overall.coverage, 0);
  assert.equal(result.overall.totalSpendUsd, 0);
  assert.ok(Number.isFinite(result.overall.coverage));
  assert.deepEqual(
    result.axes.map((a) => a.axis),
    [
      CohortAxis.Harness,
      CohortAxis.AutonomyBand,
      CohortAxis.ClosedloopUser,
      CohortAxis.LengthBand,
    ]
  );
  for (const oneAxis of result.axes) {
    assert.deepEqual(oneAxis.buckets, []);
  }
});

test("ISS-6758: a zero-spend cohort reports 0 coverage rather than NaN", () => {
  const result = foldCohortGroups([
    group({ harness: "opencode", covered_spend_usd: 0, total_spend_usd: 0 }),
  ]);
  const cell = bucket(result, CohortAxis.Harness, "opencode");
  assert.equal(cell.coverage, 0);
  assert.equal(Number.isNaN(cell.coverage), false);
});

test("ISS-6758: SQL NULL sums (no matching rows) coalesce to zero spend", () => {
  const result = foldCohortGroups([
    group({
      covered_spend_usd: null,
      total_spend_usd: null,
      spend_low_conf_usd: null,
      spend_medium_conf_usd: null,
      spend_high_conf_usd: null,
      session_count: 1,
    }),
  ]);
  assert.equal(result.overall.totalSpendUsd, 0);
  assert.equal(result.overall.spendHighConfUsd, 0);
  assert.equal(result.overall.sessionCount, 1);
});

test("ISS-6758: the confidence distribution is summed per cohort too", () => {
  const result = foldCohortGroups([
    group({
      harness: "claude_code",
      total_spend_usd: 10,
      covered_spend_usd: 6,
      spend_low_conf_usd: 1,
      spend_medium_conf_usd: 2,
      spend_high_conf_usd: 4,
    }),
    group({
      harness: "claude_code",
      autonomy_band: AutonomyBand.Agentic,
      total_spend_usd: 10,
      covered_spend_usd: 4,
      spend_low_conf_usd: 3,
      spend_medium_conf_usd: 0,
      spend_high_conf_usd: 5,
    }),
  ]);
  const cc = bucket(result, CohortAxis.Harness, "claude_code");
  assert.ok(approx(cc.spendLowConfUsd, 4));
  assert.ok(approx(cc.spendMediumConfUsd, 2));
  assert.ok(approx(cc.spendHighConfUsd, 9));
  assert.ok(
    cc.spendLowConfUsd + cc.spendMediumConfUsd + cc.spendHighConfUsd <
      cc.totalSpendUsd
  );
});

test("ISS-6758: getActivityCoverage reads the rows the writer persisted", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "activity-coverage-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_activity_metrics");

    const empty = await getActivityCoverage(activityCoverageRawRead(db.prisma));
    assert.equal(empty.overall.sessionCount, 0);

    for (const [id, harness, covered, total] of [
      ["m-1", "claude_code", 3, 4],
      ["m-2", "claude_code", 2, 2],
      ["m-3", "codex", 0, 5],
    ] as const) {
      await db.run(
        `INSERT INTO session_activity_metrics
           (session_id, harness, autonomy_band, closedloop_user, length_band,
            started_day, coverage, covered_spend_usd, total_spend_usd,
            spend_low_conf_usd, spend_medium_conf_usd, spend_high_conf_usd,
            segment_count, covered_segment_count, version, metric_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, 0, 0, $7, 1, 1, 4, 1, $9)`,
        id,
        harness,
        harness === "codex" ? AutonomyBand.Agentic : AutonomyBand.HumanSteered,
        harness === "codex" ? 0 : 1,
        harness === "codex" ? LengthBand.Long : LengthBand.Short,
        covered / total,
        covered,
        total,
        NOW
      );
    }

    const result = await getActivityCoverage(
      activityCoverageRawRead(db.prisma)
    );
    assert.equal(result.overall.sessionCount, 3);
    assert.ok(approx(result.overall.coverage, 5 / 11));
    const byHarness = axis(result, CohortAxis.Harness);
    assert.deepEqual(
      byHarness.buckets.map((b) => b.bucket),
      ["claude_code", "codex"]
    );
    assert.ok(
      approx(bucket(result, CohortAxis.Harness, "claude_code").coverage, 5 / 6)
    );
    assert.ok(approx(bucket(result, CohortAxis.Harness, "codex").coverage, 0));
    assert.deepEqual(
      axis(result, CohortAxis.ClosedloopUser).buckets.map((b) => b.bucket),
      ["closedloop", "external"]
    );
    assert.deepEqual(
      axis(result, CohortAxis.LengthBand).buckets.map((b) => b.bucket),
      [LengthBand.Short, LengthBand.Long]
    );
    assert.equal(result.staleSessionCount, 0);

    await db.run(
      `INSERT INTO session_activity_metrics
         (session_id, harness, autonomy_band, closedloop_user, length_band,
          started_day, coverage, covered_spend_usd, total_spend_usd,
          spend_low_conf_usd, spend_medium_conf_usd, spend_high_conf_usd,
          segment_count, covered_segment_count, version, metric_version, updated_at)
       VALUES ('m-old', 'claude_code', $1, 1, $2, NULL, 0, 0, 100, 0, 0, 0, 1, 0, 4, $3, $4)`,
      AutonomyBand.HumanSteered,
      LengthBand.Short,
      ATTRIBUTION_METRIC_VERSION - 1,
      NOW
    );
    const withStale = await getActivityCoverage(
      activityCoverageRawRead(db.prisma)
    );
    assert.equal(withStale.staleSessionCount, 1);
    assert.equal(withStale.overall.sessionCount, 3);
    assert.ok(approx(withStale.overall.coverage, 5 / 11));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6758: an off-formula row is excluded from every cell and counted", () => {
  const result = foldCohortGroups([
    group({
      harness: "claude_code",
      covered_spend_usd: 8,
      total_spend_usd: 8,
      session_count: 4,
    }),
    group({
      harness: "claude_code",
      formula_offset: -1,
      covered_spend_usd: 0,
      total_spend_usd: 8,
      session_count: 2,
    }),
  ]);

  assert.ok(
    approx(bucket(result, CohortAxis.Harness, "claude_code").coverage, 1)
  );
  assert.equal(result.overall.sessionCount, 4);
  assert.ok(approx(result.overall.coverage, 1));
  assert.equal(result.staleSessionCount, 2);
  assert.equal(result.unrecognizedFormulaSessionCount, 0);
});

test("ISS-6758: a row AHEAD of this build's formula is counted apart from a stale one", () => {
  const result = foldCohortGroups([
    group({ session_count: 3, covered_spend_usd: 1, total_spend_usd: 1 }),
    group({ formula_offset: -1, session_count: 2 }),
    group({ formula_offset: 1, session_count: 5 }),
  ]);
  assert.equal(result.overall.sessionCount, 3);
  assert.equal(result.staleSessionCount, 2);
  assert.equal(result.unrecognizedFormulaSessionCount, 5);
});

test("ISS-6758: a corpus entirely on the current formula reports no stale sessions", () => {
  const result = foldCohortGroups([group({ session_count: 3 })]);
  assert.equal(result.staleSessionCount, 0);
  assert.equal(result.unrecognizedFormulaSessionCount, 0);
});

test("ISS-6758: a bigint 0/1 from the driver does not collapse the boolean axis", () => {
  const result = foldCohortGroups([
    group({ closedloop_user: 0n, formula_offset: 0n }),
    group({ closedloop_user: 1n, formula_offset: 0n, harness: "codex" }),
  ]);
  assert.deepEqual(
    axis(result, CohortAxis.ClosedloopUser).buckets.map((b) => b.bucket),
    ["closedloop", "external"]
  );
  assert.equal(result.staleSessionCount, 0);
});

test("ISS-6758: a failing read degrades to undefined, not to a measured zero", async () => {
  const logged: string[] = [];
  const failing: ActivityCoverageRawRead = () =>
    Promise.reject(new Error("no such table: session_activity_metrics"));
  assert.equal(
    await readActivityCoverageOrUnknown(failing, logged.push.bind(logged)),
    undefined
  );
  assert.equal(logged.length, 1);
  assert.match(logged[0], MISSING_TABLE_RE);
});

test("ISS-6758: a succeeding read is returned unchanged by the degrading wrapper", async () => {
  const rows = [group({ covered_spend_usd: 1, total_spend_usd: 2 })];
  const source: ActivityCoverageRawRead = <T>(
    _sql: string,
    ...values: unknown[]
  ) => {
    assert.deepEqual(values, [ATTRIBUTION_METRIC_VERSION]);
    return Promise.resolve(rows as T);
  };
  const result = await readActivityCoverageOrUnknown(source, () => undefined);
  assert.ok(result);
  assert.ok(approx(result.overall.coverage, 0.5));
});
