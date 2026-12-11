import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createBranchMetricEventEvidenceMethods } from "../src/main/database/branch-metric-event-provenance.js";
import { AC_T1, withAcDb } from "./branch-reads-ac-test-helpers.js";

const SEGMENT_INDEX = "idx_session_activity_segments_session_start";
const MATERIALIZED_SEGMENTS_PATTERN = /MATERIALIZE admitted_activity_segments/i;
const WINNER_LOOKUP_PATTERN = new RegExp(
  String.raw`CORRELATED SCALAR SUBQUERY[\s\S]*?SEARCH session_activity_segments USING INDEX ${SEGMENT_INDEX} \(session_id=\? AND start_ms<\?\)`
);

describe("Branch phase evidence query plan", () => {
  test("admits segments without materializing them, and finds each winner by index", async () => {
    await withAcDb(async (db) => {
      const sql = await captureEvidenceSql();
      assert.ok(sql.length > 0, "no SQL was captured");
      const plan = await db.prisma.client.$queryRawUnsafe<{ detail: string }[]>(
        `EXPLAIN QUERY PLAN ${sql}`,
        null,
        AC_T1
      );
      const planText = plan.map((row) => row.detail).join("\n");

      assert.ok(
        sql.includes("admitted_activity_segments"),
        "the statement must still name the CTE this guard is about"
      );
      assert.doesNotMatch(
        planText,
        MATERIALIZED_SEGMENTS_PATTERN,
        `the admitted-segment CTE must stay flattened; plan was:\n${planText}`
      );
      assert.match(
        planText,
        WINNER_LOOKUP_PATTERN,
        `the per-event winner lookup must be a range seek on ${SEGMENT_INDEX}; plan was:\n${planText}`
      );
    });
  });
});

function captureEvidenceSql(): Promise<string> {
  let captured = "";
  const recorder = {
    read: (run: (reader: unknown) => unknown) =>
      run({
        $queryRawUnsafe: (sql: string) => {
          captured = sql;
          return Promise.resolve([]);
        },
      }),
  } as never;
  return createBranchMetricEventEvidenceMethods(recorder)
    .readBranchMetricEventEvidence({ bounds: { endIso: AC_T1 } })
    .then(() => captured);
}
