import assert from "node:assert/strict";
import { test } from "vitest";
import { componentUsageResyncChunkSelectSql } from "../src/main/database/component-usage-resync-heal.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const USAGE_COVERING_INDEX = "sqlite_autoindex_agent_component_session_usage_1";

const TEMP_B_TREE = "TEMP B-TREE";

const CORRELATED_SUBQUERY = "CORRELATED SCALAR SUBQUERY";

function planParams(hasKeysetBound: boolean): (string | number)[] {
  const cap = 500;
  const passStart = "2026-09-01T00:00:00.000Z";
  const chunkSize = 25;
  return hasKeysetBound
    ? ["00000000-0000-4000-8000-000000000000", cap, passStart, chunkSize]
    : [cap, passStart, chunkSize];
}

test("ISS-7701: discovery groups over the covering index and never sorts", async () => {
  const plan = await planFor(false);

  assert.ok(
    plan.some(
      (step) => step.startsWith("SCAN") && step.includes(USAGE_COVERING_INDEX)
    ),
    `the grouped scan must stay on the usage covering index; plan was:\n${plan.join("\n")}`
  );
  assert.ok(
    !plan.some((step) => step.includes(TEMP_B_TREE)),
    `the keyset order must come from the index, not a sort; plan was:\n${plan.join("\n")}`
  );
});

test("ISS-7701: the keyset bound is a range scan, not a residual filter", async () => {
  const plan = await planFor(true);

  assert.ok(
    plan.some(
      (step) =>
        step.startsWith("SEARCH") &&
        step.includes(USAGE_COVERING_INDEX) &&
        step.includes("session_id>?")
    ),
    `the bound must range over the index so a chunk skips what it has passed; plan was:\n${plan.join("\n")}`
  );
  assert.ok(
    !plan.some((step) => step.includes(TEMP_B_TREE)),
    `plan was:\n${plan.join("\n")}`
  );
});

test("ISS-7701: both post-filters are per-GROUP probes, not per-ROW ones", async () => {
  for (const hasKeysetBound of [false, true]) {
    const plan = await planFor(hasKeysetBound);
    const correlated = plan.filter((step) =>
      step.includes(CORRELATED_SUBQUERY)
    );

    assert.equal(
      correlated.length,
      2,
      `both post-filters must sit in HAVING; plan was:\n${plan.join("\n")}`
    );
    assert.ok(
      plan.some((step) => step.includes("sessions")),
      `the pass-start bound must still be enforced in the read; plan was:\n${plan.join("\n")}`
    );
    assert.ok(
      plan.some((step) => step.includes("component_usage_resync_seen")),
      `the marker must still exclude already-asked sessions; plan was:\n${plan.join("\n")}`
    );
  }
});

async function planFor(hasKeysetBound: boolean): Promise<string[]> {
  const { db, close } = await openTestPrisma();
  try {
    const result = await db.query(
      `EXPLAIN QUERY PLAN ${componentUsageResyncChunkSelectSql(hasKeysetBound)}`,
      planParams(hasKeysetBound)
    );
    return result.rows.map((row) => String(row.detail));
  } finally {
    await close();
  }
}
