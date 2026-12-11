import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  createQueryPerfRecorder,
  QUERY_DURATION_BUCKET_BOUNDS_MS,
  sqlStatementFamily,
} from "../src/main/database/db-host/db-host-query-perf.js";
import { SqlStatementFamily } from "../src/main/telemetry/telemetry-protocol.js";

const OVERFLOW_BUCKET = QUERY_DURATION_BUCKET_BOUNDS_MS.length;

describe("query-duration accumulator (ISS-6339)", () => {
  test("a slow statement moves the histogram and the slow counter", () => {
    const recorder = createQueryPerfRecorder({ slowQueryThresholdMs: 100 });
    recorder.record("SELECT 1", 0.4);
    recorder.record("SELECT 1", 0.4);
    recorder.record(
      'SELECT COUNT(*) FROM "events" WHERE "session_id" = ?1',
      4200
    );

    const sample = recorder.drain();
    assert.ok(sample);
    const [select] = sample.families;
    assert.equal(select.family, SqlStatementFamily.Select);
    assert.equal(select.count, 3);
    assert.equal(select.slowCount, 1);
    assert.equal(select.maxDurationMs, 4200);
    assert.equal(select.buckets[0], 2);
    assert.equal(select.buckets[OVERFLOW_BUCKET], 1);
    assert.equal(
      select.buckets.reduce((sum, count) => sum + count, 0),
      3
    );
  });

  test("a statement at the threshold counts as slow, one below it does not", () => {
    const recorder = createQueryPerfRecorder({ slowQueryThresholdMs: 100 });
    recorder.record("SELECT 1", 100);
    recorder.record("SELECT 1", 99.9);
    const sample = recorder.drain();
    assert.equal(sample?.families[0].slowCount, 1);
    assert.equal(sample?.slowQueryThresholdMs, 100);
  });

  test("families are separate rows, and a duration is never labelled by SQL text", () => {
    const recorder = createQueryPerfRecorder();
    recorder.record('INSERT INTO "sessions" ("id") VALUES (?1)', 3);
    recorder.record('UPDATE "sessions" SET "status" = ?1', 3);
    recorder.record('DELETE FROM "events" WHERE "id" = ?1', 3);
    recorder.record("PRAGMA wal_checkpoint(TRUNCATE)", 3);

    const sample = recorder.drain();
    assert.ok(sample);
    assert.deepEqual(
      sample.families.map((row) => row.family).sort(),
      [
        SqlStatementFamily.Delete,
        SqlStatementFamily.Insert,
        SqlStatementFamily.Pragma,
        SqlStatementFamily.Update,
      ].sort()
    );
    const families: readonly string[] = Object.values(SqlStatementFamily);
    for (const row of sample.families) {
      assert.ok(families.includes(row.family));
    }
    assert.ok(sample.families.length <= families.length);
  });

  test("an idle window drains to null rather than a zeroed sample", () => {
    const recorder = createQueryPerfRecorder();
    assert.equal(recorder.drain(), null);
    recorder.record("SELECT 1", 1);
    assert.ok(recorder.drain());
    assert.equal(recorder.drain(), null);
  });

  test("a duration that cannot describe a statement is left out entirely", () => {
    const recorder = createQueryPerfRecorder();
    recorder.record("SELECT 1", Number.NaN);
    recorder.record("SELECT 1", -1);
    recorder.record("SELECT 1", Number.POSITIVE_INFINITY);
    assert.equal(recorder.drain(), null);
  });
});

describe("statement-family classifier (ISS-6339)", () => {
  test("classifies each family from its leading keyword", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["SELECT 1", SqlStatementFamily.Select],
      ['  select "a" from "b"', SqlStatementFamily.Select],
      ["WITH x AS (SELECT 1) SELECT * FROM x", SqlStatementFamily.Select],
      ["INSERT INTO t VALUES (1)", SqlStatementFamily.Insert],
      ["UPDATE t SET a = 1", SqlStatementFamily.Update],
      ["DELETE FROM t", SqlStatementFamily.Delete],
      ["PRAGMA journal_mode", SqlStatementFamily.Pragma],
      ["CREATE INDEX i ON t(a)", SqlStatementFamily.Ddl],
      ["BEGIN DEFERRED", SqlStatementFamily.Transaction],
      ["COMMIT", SqlStatementFamily.Transaction],
    ];
    for (const [sql, family] of cases) {
      assert.equal(sqlStatementFamily(sql), family, sql);
    }
  });

  test("looks past comments and parentheses Prisma actually emits", () => {
    assert.equal(
      sqlStatementFamily("-- traceparent=00-abc\nSELECT 1"),
      SqlStatementFamily.Select
    );
    assert.equal(
      sqlStatementFamily("/* db=main */ SELECT 1"),
      SqlStatementFamily.Select
    );
    assert.equal(
      sqlStatementFamily("(SELECT 1) UNION (SELECT 2)"),
      SqlStatementFamily.Select
    );
  });

  test("an unmapped or empty statement is `other`, never a thrown error", () => {
    assert.equal(sqlStatementFamily(""), SqlStatementFamily.Other);
    assert.equal(sqlStatementFamily("VACUUM"), SqlStatementFamily.Other);
    assert.equal(sqlStatementFamily("SELECTED"), SqlStatementFamily.Other);
    assert.equal(sqlStatementFamily("DELETED_ROWS"), SqlStatementFamily.Other);
  });
});
