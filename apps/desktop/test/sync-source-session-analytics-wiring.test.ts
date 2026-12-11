import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const ROLLUP_EST_COST = 4.44;
const AUTHORITATIVE_COST = 9.99;
const PARTIAL_AUTHORITATIVE_COST = 4.2;
const CORRUPT_NEGATIVE_COST = -1;

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

async function seedSession(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  id: string,
  costUsdEstimated: number | null,
  estCost: number | null
) {
  await db.run(
    `INSERT INTO sessions (id, status, started_at, updated_at, ended_at, cost_usd_estimated)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    "inactive",
    "2026-08-20T00:00:00.000Z",
    "2026-08-20T06:00:00.000Z",
    "2026-08-20T05:00:00.000Z",
    costUsdEstimated
  );
  await db.run(
    `INSERT INTO session_analytics
       (session_id, started_at, started_day, status, harness, is_human,
        human_turns, agent_turns, event_count, tool_invocations, error_events,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        est_cost, runtime_ms, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    "2026-08-20T00:00:00.000Z",
    "2026-08-20",
    "inactive",
    "claude",
    0,
    2,
    3,
    5,
    1,
    0,
    100,
    200,
    0,
    0,
    estCost,
    1000,
    "2026-08-20T06:00:00.000Z"
  );
}

async function seedTokenUsage(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  id: string,
  rows: { model: string; costUsd: number | null }[]
) {
  for (const row of rows) {
    await db.run(
      `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, created_at, cost_usd_estimated)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      row.model,
      100,
      200,
      "2026-08-20T01:00:00.000Z",
      row.costUsd
    );
  }
}

async function withSeededDb<T>(
  costUsdEstimated: number | null,
  run: (db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>) => Promise<T>,
  estCost: number | null = ROLLUP_EST_COST,
  tokenUsage: { model: string; costUsd: number | null }[] = []
): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7813-wiring-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-20T06:00:00.000Z",
    });
    try {
      await seedSession(db, "sess-1", costUsdEstimated, estCost);
      await seedTokenUsage(db, "sess-1", tokenUsage);
      return await run(db);
    } finally {
      await db.close?.();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function loadedSession(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>
) {
  const [session] = await db.syncSource.loadSyncedSessions(
    ["sess-1"],
    emptyAttributionCache()
  );
  if (!session) {
    throw new Error("the session did not hydrate");
  }
  return session;
}

async function syncedCostUsd(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>
): Promise<number | null | undefined> {
  return (await loadedSession(db)).sessionAnalytics?.estimatedCostUsd;
}

test("a valid analytics cost wins before the pricing-window guard", async () => {
  await withSeededDb(
    AUTHORITATIVE_COST,
    async (db) => {
      assert.equal(await syncedCostUsd(db), ROLLUP_EST_COST);
    },
    ROLLUP_EST_COST,
    [
      { costUsd: 1.5, model: "claude-sonnet-4-5" },
      { costUsd: null, model: "some-unpriced-model" },
    ]
  );
});

test("a valid analytics cost still syncs when the authoritative cost is null", async () => {
  await withSeededDb(null, async (db) => {
    const session = await loadedSession(db);
    assert.equal(session.sessionAnalytics?.estimatedCostUsd, ROLLUP_EST_COST);
  });
});

test("an UNKNOWN est_cost falls back to the authoritative total, not to zero", async () => {
  await withSeededDb(
    AUTHORITATIVE_COST,
    async (db) => {
      const session = await loadedSession(db);
      assert.equal(
        session.sessionAnalytics?.estimatedCostUsd,
        AUTHORITATIVE_COST
      );
      assert.notEqual(session.sessionAnalytics?.estimatedCostUsd, 0);
    },
    null
  );
});

test("both totals unknown syncs an explicit null", async () => {
  await withSeededDb(
    null,
    async (db) => {
      const session = await loadedSession(db);
      assert.equal(session.sessionAnalytics?.estimatedCostUsd, null);
      assert.equal(
        Object.hasOwn(session.sessionAnalytics ?? {}, "estimatedCostUsd"),
        true,
        "unknown is a value, not an omitted field"
      );
    },
    null
  );
});

test("a partial authoritative total is not reached for when the window is unpriced", async () => {
  await withSeededDb(
    PARTIAL_AUTHORITATIVE_COST,
    async (db) => {
      const cost = await syncedCostUsd(db);
      assert.notEqual(
        cost,
        PARTIAL_AUTHORITATIVE_COST,
        "the partial sum must not reach the wire"
      );
      assert.equal(cost, null);
    },
    null,
    [
      { costUsd: 1.5, model: "claude-sonnet-4-5" },
      { costUsd: null, model: "some-unpriced-model" },
    ]
  );
});

test("a fully priced window still falls back to the authoritative total", async () => {
  await withSeededDb(
    AUTHORITATIVE_COST,
    async (db) => {
      assert.equal(await syncedCostUsd(db), AUTHORITATIVE_COST);
    },
    null,
    [{ costUsd: 1.5, model: "claude-sonnet-4-5" }]
  );
});

test("no analytics row omits the analytics section", async () => {
  await withSeededDb(AUTHORITATIVE_COST, async (db) => {
    await db.run(
      "DELETE FROM session_analytics WHERE session_id = ?",
      "sess-1"
    );
    const session = await loadedSession(db);
    assert.equal(session.sessionAnalytics, undefined);
  });
});

test("a real zero remains zero and is not confused with unknown", async () => {
  await withSeededDb(
    0,
    async (db) => {
      const session = await loadedSession(db);
      assert.equal(session.sessionAnalytics?.estimatedCostUsd, 0);
      assert.equal(
        Object.hasOwn(session.sessionAnalytics ?? {}, "estimatedCostUsd"),
        true
      );
    },
    null
  );
});

test("a negative stored est_cost is skipped for the next valid candidate", async () => {
  await withSeededDb(
    AUTHORITATIVE_COST,
    async (db) => {
      assert.equal(await syncedCostUsd(db), AUTHORITATIVE_COST);
    },
    CORRUPT_NEGATIVE_COST
  );
});

test("a non-finite stored est_cost never reaches the wire", async () => {
  await withSeededDb(
    null,
    async (db) => {
      await db.run(
        "UPDATE session_analytics SET est_cost = 9e999 WHERE session_id = ?",
        "sess-1"
      );
      const cost = await syncedCostUsd(db);
      assert.equal(cost, null);
    },
    null
  );
});

test("a blank stored cost syncs as unknown, not as a measured zero", async () => {
  await withSeededDb(
    null,
    async (db) => {
      await db.run(
        "UPDATE session_analytics SET est_cost = '' WHERE session_id = ?",
        "sess-1"
      );
      await db.run(
        "UPDATE sessions SET cost_usd_estimated = '' WHERE id = ?",
        "sess-1"
      );
      const cost = await syncedCostUsd(db);
      assert.equal(cost, null);
      assert.notEqual(cost, 0);
    },
    null
  );
});

test("a stored cost past the destination column's range syncs as unknown", async () => {
  await withSeededDb(
    null,
    async (db) => {
      await db.run(
        "UPDATE session_analytics SET est_cost = 100000000 WHERE session_id = ?",
        "sess-1"
      );
      assert.equal(await syncedCostUsd(db), null);
    },
    null
  );
});
