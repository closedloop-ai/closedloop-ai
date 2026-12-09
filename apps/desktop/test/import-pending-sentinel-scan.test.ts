import assert from "node:assert/strict";
import { test } from "vitest";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";
import { createStoreHealthMethods } from "../src/main/database/store-health-methods.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { openTestPrisma } from "./prisma-test-utils.js";

type QueryPlanRow = { detail: string };
type SqliteMasterRow = { sql: string | null };

const PENDING_INDEX_NAME = "idx_sessions_data_revision_pending";
const SNAPSHOT_LIMIT = 1000;
const LIVE_DATA_REVISION = 7;

const PENDING_INDEX_PLAN_RE = new RegExp(`INDEX ${PENDING_INDEX_NAME}`);
const ORDER_BY_ID_RE = /ORDER\s+BY\s+[^;]*\bid`?\s+ASC/i;
const TEMP_BTREE_SORT_PLAN_RE = /TEMP B-TREE FOR ORDER BY/i;
const SENTINEL_PARTIAL_PREDICATE_RE = new RegExp(
  `WHERE\\s+data_revision\\s*=\\s*${DATA_REVISION_IMPORT_PENDING}\\b`
);
const SESSIONS_READ_RE = /\bsessions\b/;

async function explain(
  prisma: DesktopPrisma,
  statement: CapturedStatement
): Promise<string> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<QueryPlanRow[]>(
      `EXPLAIN QUERY PLAN ${statement.sql}`,
      ...statement.args
    )
  );
  return rows.map((row) => row.detail).join(" | ");
}

async function readPendingIndexDdl(
  prisma: DesktopPrisma
): Promise<string | undefined> {
  const [row] = await prisma.read((reader) =>
    reader.$queryRawUnsafe<SqliteMasterRow[]>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = $1",
      PENDING_INDEX_NAME
    )
  );
  return row?.sql ?? undefined;
}

function atLiveRevision(statement: CapturedStatement): CapturedStatement {
  return {
    sql: statement.sql,
    args: statement.args.map((arg) =>
      Number(arg) === DATA_REVISION_IMPORT_PENDING ? LIVE_DATA_REVISION : arg
    ),
  };
}

test("ISS-5336: the sentinel sample plans on the partial index, not a sessions scan", async () => {
  const captured: CapturedStatement[] = [];
  const handle = await openTestPrisma(createWriteQueue(), {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    const indexDdl = await readPendingIndexDdl(handle.prisma);
    assert.ok(
      indexDdl,
      `${PENDING_INDEX_NAME} is missing from the migrated schema`
    );
    assert.match(
      indexDdl,
      SENTINEL_PARTIAL_PREDICATE_RE,
      `${PENDING_INDEX_NAME} must be partial on the sentinel the probe queries for, got: ${indexDdl}`
    );

    captured.length = 0;
    await createStoreHealthMethods(handle.prisma).listImportPendingSessionIds(
      SNAPSHOT_LIMIT
    );
    const sessionsReads = captured.filter((statement) =>
      SESSIONS_READ_RE.test(statement.sql)
    );
    assert.equal(
      sessionsReads.length,
      1,
      `the probe must be ONE read of sessions for this plan to cover it, got: ${JSON.stringify(sessionsReads.map((statement) => statement.sql))}`
    );
    const [probe] = sessionsReads;
    assert.ok(
      probe.args.some((arg) => Number(arg) === DATA_REVISION_IMPORT_PENDING),
      `the probe must bind the sentinel for SQLite to reach the partial index, got: ${JSON.stringify(probe.args)}`
    );
    assert.match(
      probe.sql,
      ORDER_BY_ID_RE,
      `the probe must still ask for its id order for the sort assertion below to mean anything, got: ${probe.sql}`
    );

    const sentinelPlan = await explain(handle.prisma, probe);
    assert.match(
      sentinelPlan,
      PENDING_INDEX_PLAN_RE,
      `the probe must plan on ${PENDING_INDEX_NAME}, got: ${sentinelPlan}`
    );
    assert.doesNotMatch(
      sentinelPlan,
      TEMP_BTREE_SORT_PLAN_RE,
      `${PENDING_INDEX_NAME} must supply the id order itself, not a sort, got: ${sentinelPlan}`
    );

    const livePlan = await explain(handle.prisma, atLiveRevision(probe));
    assert.doesNotMatch(
      livePlan,
      PENDING_INDEX_PLAN_RE,
      `a non-sentinel revision cannot imply the partial predicate, got: ${livePlan}`
    );
  } finally {
    await handle.close();
  }
});
