import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { MAX_DASHBOARD_PLAN_PAGE_LIMIT } from "../src/main/database/db-constants.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const NOW = "2026-06-22T00:00:00.000Z";
const T1 = "2026-06-20T10:00:00.000Z";

test("getPlans caps the page at MAX_DASHBOARD_PLAN_PAGE_LIMIT and honors limit/offset", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-plan-window-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    const planCount = MAX_DASHBOARD_PLAN_PAGE_LIMIT + 20;
    const planAt = (i: number) =>
      new Date(Date.parse(T1) + i * 60_000).toISOString();
    const seeded = Array.from({ length: planCount }, (_, i) => ({
      content: `Plan ${i}`,
      timestamp: planAt(i),
    }));
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, metadata)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude', $3)`,
      "s-many-plans",
      T1,
      JSON.stringify({ plans: seeded })
    );
    const expectedTitleAt = (rank: number) => `Plan ${planCount - 1 - rank}`;

    const defaulted = await db.dashboard.getPlans();
    assert.equal(defaulted.length, MAX_DASHBOARD_PLAN_PAGE_LIMIT);
    assert.equal(defaulted[0]?.title, expectedTitleAt(0));

    const greedy = await db.dashboard.getPlans({ limit: planCount * 10 });
    assert.equal(greedy.length, MAX_DASHBOARD_PLAN_PAGE_LIMIT);

    const firstPage = await db.dashboard.getPlans({ limit: 5 });
    const secondPage = await db.dashboard.getPlans({ limit: 5, offset: 5 });
    assert.deepEqual(
      firstPage.map((p) => p.title),
      [0, 1, 2, 3, 4].map(expectedTitleAt)
    );
    assert.deepEqual(
      secondPage.map((p) => p.title),
      [5, 6, 7, 8, 9].map(expectedTitleAt)
    );
    assert.equal(firstPage[0]?.content, expectedTitleAt(0));

    const floored = await db.dashboard.getPlans({ limit: -1, offset: -5 });
    assert.deepEqual(
      floored.map((p) => p.title),
      [expectedTitleAt(0)]
    );

    const beyond = await db.dashboard.getPlans({ offset: planCount });
    assert.deepEqual(beyond, []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
