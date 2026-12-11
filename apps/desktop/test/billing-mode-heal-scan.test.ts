import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { billingModeHealChunkSelectSql } from "../src/main/database/billing-mode-heal.js";
import { openTestDb } from "./agent-db-test-utils.js";

type QueryPlanRow = { detail: string };

const PASS_START = "2026-06-02T00:00:00.000Z";
const KEYSET_BOUND = "s-a";
const CHUNK_SIZE = 25;
const HARNESS = "copilot";

const ID_RANGE_SEARCH_RE = /SEARCH .*\(id>\?\)/;
const FULL_SCAN_RE = /\bSCAN\b/;

async function explain(
  db: Awaited<ReturnType<typeof openTestDb>>,
  sql: string,
  ...params: unknown[]
): Promise<string> {
  const rows = await db.prisma.client.$queryRawUnsafe<QueryPlanRow[]>(
    `EXPLAIN QUERY PLAN ${sql}`,
    ...params
  );
  return rows.map((row) => row.detail).join(" | ");
}

test("ISS-5259: the bounded chunk read plans as an id range, not a full scan", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-eqp-"));
  const db = await openTestDb(dir);
  try {
    const boundedPlan = await explain(
      db,
      billingModeHealChunkSelectSql(true),
      HARNESS,
      KEYSET_BOUND,
      PASS_START,
      CHUNK_SIZE
    );

    assert.match(
      boundedPlan,
      ID_RANGE_SEARCH_RE,
      `chunk 1+ must SEARCH by id range, got: ${boundedPlan}`
    );
    assert.doesNotMatch(
      boundedPlan,
      FULL_SCAN_RE,
      `chunk 1+ must not fall back to a full scan, got: ${boundedPlan}`
    );

    const unboundedPlan = await explain(
      db,
      billingModeHealChunkSelectSql(false),
      HARNESS,
      PASS_START,
      CHUNK_SIZE
    );
    assert.match(
      unboundedPlan,
      FULL_SCAN_RE,
      `chunk 0 has no bound to range over, got: ${unboundedPlan}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-12439: the migrated schema still names the primary-key autoindex billingModeHealChunkSelectSql pins", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "billing-heal-autoindex-"));
  const db = await openTestDb(dir);
  try {
    const rows = await db.prisma.client.$queryRawUnsafe<{ name: string }[]>(
      `SELECT name FROM sqlite_master
       WHERE type = 'index' AND tbl_name = 'sessions' AND name = $1`,
      "sqlite_autoindex_sessions_1"
    );
    assert.equal(
      rows.length,
      1,
      "sqlite_autoindex_sessions_1 must exist on `sessions` — if a migration " +
        "rebuilds the table with a different constraint order, " +
        "billingModeHealChunkSelectSql's INDEXED BY throws a prepare error on " +
        "every heal chunk; update that pin alongside the migration that moves it"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
