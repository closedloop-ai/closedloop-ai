import assert from "node:assert/strict";
import { test } from "vitest";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import {
  makeCapture,
  type PlanCapture,
  planKeyFor,
  upsertPlans,
} from "../src/main/plans/plan-store.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

type QueryPlanRow = { detail: string };
type SqliteMasterRow = { sql: string | null };

const NOW = "2026-08-19T12:00:00.000Z";
const HARNESS = "claude";
const PLANS_DIR = "/home/dev/.claude/plans";
const PLAN_FILE_NAME = "refactor-the-writer-queue.md";
const PLAN_FILE = `${PLANS_DIR}/${PLAN_FILE_NAME}`;
const PLAN_KEY = planKeyFor(planCapture("key-derivation"));

const KEY_HARNESS_INDEX_NAME = "idx_plans_key_harness";
const SESSION_KEY_INDEX_NAME = "idx_plans_session_key";

const KEY_HARNESS_SEEK_RE = new RegExp(
  `SEARCH plans USING (?:COVERING )?INDEX ${KEY_HARNESS_INDEX_NAME} \\(plan_key=\\? AND harness=\\?\\)`
);
const PLANS_SCAN_RE = /\bSCAN plans\b/;
const PARTIAL_PREDICATE_RE = /WHERE\s+plan_key\s+IS\s+NOT\s+NULL/i;
const DEDUP_READ_RE = /SELECT\s+id\s+FROM\s+plans\b/i;
const FILE_PATH_BRANCH_RE = /\bfile_path\b/;

function planCapture(sessionId: string): PlanCapture {
  return makeCapture({
    harness: HARNESS,
    source: "claude-plan-file",
    captureMethod: "file",
    sessionId,
    content: "# Refactor the writer queue\n\nStep one.\n",
    filePath: PLAN_FILE,
    confidence: 1.0,
    sourceEventRef: `plansdir:${PLAN_FILE_NAME}`,
    capturedAt: NOW,
  });
}

function sessionOnlyCapture(sessionId: string): PlanCapture {
  return makeCapture({
    harness: HARNESS,
    source: "transcript",
    captureMethod: "extractor",
    sessionId,
    content: "# Drain the outbox\n\nStep one.\n",
    confidence: 1.0,
    capturedAt: NOW,
  });
}

async function seedKeyedPlanWithoutFile(
  h: OpenTestPrisma,
  id: string
): Promise<void> {
  await h.db.query(
    `INSERT INTO plans
       (id, title, status, source, capture_method, harness,
        created_from_session_id, plan_key, file_path, needs_confirmation,
        confidence, created_at, updated_at)
     VALUES ($1, 'Legacy', 'active', 'captured', 'extractor', $2,
             NULL, $3, NULL, 0, 1.0, $4, $4)`,
    [id, HARNESS, PLAN_KEY, NOW]
  );
}

async function explain(
  h: OpenTestPrisma,
  statement: CapturedStatement
): Promise<string> {
  const rows = await h.prisma.read((reader) =>
    reader.$queryRawUnsafe<QueryPlanRow[]>(
      `EXPLAIN QUERY PLAN ${statement.sql}`,
      ...statement.args
    )
  );
  return rows.map((row) => row.detail).join(" | ");
}

async function readIndexDdl(
  h: OpenTestPrisma,
  name: string
): Promise<string | undefined> {
  const [row] = await h.prisma.read((reader) =>
    reader.$queryRawUnsafe<SqliteMasterRow[]>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = $1",
      name
    )
  );
  return row?.sql ?? undefined;
}

function atNullHarness(statement: CapturedStatement): CapturedStatement {
  return {
    sql: statement.sql,
    args: statement.args.map((arg) => (arg === HARNESS ? null : arg)),
  };
}

test("ISS-6754: the plans backfill dedup read seeks by plan key instead of scanning plans", async () => {
  const captured: CapturedStatement[] = [];
  const h = await openTestPrisma(createWriteQueue(), {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    const ddl = await readIndexDdl(h, KEY_HARNESS_INDEX_NAME);
    assert.ok(
      ddl,
      `${KEY_HARNESS_INDEX_NAME} is missing from the migrated schema`
    );
    assert.match(
      ddl,
      PARTIAL_PREDICATE_RE,
      `${KEY_HARNESS_INDEX_NAME} must be partial on the predicate the dedup read implies, got: ${ddl}`
    );

    const [first] = await upsertPlans(h.prisma, [planCapture("session-a")]);
    await seedKeyedPlanWithoutFile(h, "legacy-plan-row");

    captured.length = 0;
    const [again] = await upsertPlans(h.prisma, [planCapture("session-b")]);
    assert.equal(
      again.planId,
      first.planId,
      "the file capture must dedup onto its own row, not the keyed row with no file behind it"
    );
    const dedupReads = captured.filter(
      (statement) =>
        DEDUP_READ_RE.test(statement.sql) &&
        FILE_PATH_BRANCH_RE.test(statement.sql)
    );
    assert.equal(
      dedupReads.length,
      1,
      `the batch must issue ONE file-capture dedup read per capture for this plan to cover it, got: ${JSON.stringify(dedupReads.map((statement) => statement.sql))}`
    );
    const [dedupRead] = dedupReads;

    const plan = await explain(h, dedupRead);
    assert.match(
      plan,
      KEY_HARNESS_SEEK_RE,
      `the file-capture branch must seek ${KEY_HARNESS_INDEX_NAME} on both equalities, got: ${plan}`
    );
    assert.doesNotMatch(
      plan,
      PLANS_SCAN_RE,
      `the file-capture branch must not walk plans — that is the per-file cost this index removes, got: ${plan}`
    );

    const nullHarnessPlan = await explain(h, atNullHarness(dedupRead));
    assert.match(
      nullHarnessPlan,
      KEY_HARNESS_SEEK_RE,
      `a NULL harness must still seek ${KEY_HARNESS_INDEX_NAME}, got: ${nullHarnessPlan}`
    );
    assert.doesNotMatch(
      nullHarnessPlan,
      PLANS_SCAN_RE,
      `a NULL harness must not walk plans, got: ${nullHarnessPlan}`
    );

    captured.length = 0;
    await upsertPlans(h.prisma, [sessionOnlyCapture("session-d")]);
    const sessionReads = captured.filter(
      (statement) =>
        DEDUP_READ_RE.test(statement.sql) &&
        !FILE_PATH_BRANCH_RE.test(statement.sql)
    );
    assert.equal(
      sessionReads.length,
      1,
      `the session branch must issue ONE dedup read for this plan to cover it, got: ${JSON.stringify(sessionReads.map((statement) => statement.sql))}`
    );
    const sessionBranch = await explain(h, sessionReads[0]);
    assert.match(
      sessionBranch,
      new RegExp(
        `SEARCH plans USING (?:COVERING )?INDEX ${SESSION_KEY_INDEX_NAME}`
      ),
      `the session branch must keep its ${SESSION_KEY_INDEX_NAME} seek, got: ${sessionBranch}`
    );
  } finally {
    await h.close();
  }
});
