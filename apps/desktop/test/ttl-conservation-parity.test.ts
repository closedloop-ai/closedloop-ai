import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  healTokenUsageEventConservation,
  repriceUnpricedTokenUsage,
} from "../src/main/database/token-cost-maintenance.js";
import { estimateTokenCost } from "../src/shared/token-cost.js";
import { makeSession } from "./normalized-session-test-utils.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const DB_NOW = "2026-06-21T12:00:00.000Z";

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ttl-parity-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => DB_NOW,
  });
  return { db, dir };
}

function ttlSession(sessionId: string) {
  return makeSession({
    sessionId,
    model: "claude-opus-4-5",
    tokensByModel: {
      "claude-opus-4-5": {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 1000,
        cacheWriteTtl: { fiveM: 600, oneH: 400 },
      },
    },
    tokenSeries: [
      {
        timestamp: "2026-01-01T00:00:30.000Z",
        model: "claude-opus-4-5",
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 1000,
        cacheWriteTtl: { fiveM: 600, oneH: 400 },
      },
    ],
  });
}

async function usageCost(db: SqliteDb, sessionId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { cost_usd_estimated: number | null }[]
  >(
    "SELECT cost_usd_estimated FROM token_usage WHERE session_id = $1",
    sessionId
  );
  return Number(rows[0]?.cost_usd_estimated ?? 0);
}

test("conservation stays fail-closed when stale events lack the usage row's TTL provenance", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.importer.importSession(ttlSession("parity"), "claude");
    const premiumCost = await usageCost(db, "parity");
    assert.ok(premiumCost > 0);

    const staleEstimate = estimateTokenCost({
      model: "claude-opus-4-5",
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 1000,
      observedAt: "2026-01-01T00:00:30.000Z",
    });
    assert.ok(staleEstimate);
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        `UPDATE token_events SET
           cache_write_5m_tokens = NULL,
           cache_write_1h_tokens = NULL,
           cost_usd_estimated = $1
         WHERE session_id = $2`,
        staleEstimate?.costUsd ?? 0,
        "parity"
      )
    );

    await healTokenUsageEventConservation(db.prisma, () => undefined);
    assert.equal(await usageCost(db, "parity"), premiumCost);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("conservation still converges when the event series carries matching TTL provenance", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.importer.importSession(ttlSession("parity-ok"), "claude");
    const conservedCost = await usageCost(db, "parity-ok");
    assert.ok(conservedCost > 0);

    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE token_usage SET cost_usd_estimated = $1 WHERE session_id = $2",
        conservedCost + 1,
        "parity-ok"
      )
    );
    await healTokenUsageEventConservation(db.prisma, () => undefined);
    const healed = await usageCost(db, "parity-ok");
    assert.ok(Math.abs(healed - conservedCost) < 1e-9);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("partially timestamp-less event attribution fails conservation closed", async () => {
  const { db, dir } = await openTempDb();
  try {
    const timestamped = ttlSession("partial-timestamp").tokenSeries[0];
    assert.ok(timestamped);
    await db.importer.importSession(
      makeSession({
        sessionId: "partial-timestamp",
        model: "claude-opus-4-5",
        tokensByModel: {
          "claude-opus-4-5": {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 2000,
            cacheWriteTtl: { fiveM: 1200, oneH: 800 },
          },
        },
        tokenSeries: [timestamped],
      }),
      "claude"
    );

    const aggregateCost = await usageCost(db, "partial-timestamp");
    const [eventSum] = await db.prisma.client.$queryRawUnsafe<
      { cost: number | null; cache_write_tokens: number | bigint | null }[]
    >(
      `SELECT SUM(cost_usd_estimated) AS cost,
              SUM(cache_write_tokens) AS cache_write_tokens
       FROM token_events WHERE session_id = $1`,
      "partial-timestamp"
    );
    assert.equal(Number(eventSum.cache_write_tokens), 1000);
    assert.ok(aggregateCost > Number(eventSum.cost ?? 0));

    await healTokenUsageEventConservation(db.prisma, () => undefined);
    assert.equal(await usageCost(db, "partial-timestamp"), aggregateCost);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("empty tokenSeries synthesis persists the exact FEA-3419 evidence premium", async () => {
  const { db, dir } = await openTempDb();
  try {
    const oneHourTokens = 90_091;
    await db.importer.importSession(
      makeSession({
        sessionId: "evidence-empty-series",
        model: "claude-fable-5",
        tokensByModel: {
          "claude-fable-5": {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: oneHourTokens,
            cacheWriteTtl: { fiveM: 0, oneH: oneHourTokens },
          },
        },
        tokenSeries: [],
      }),
      "claude"
    );

    type CostRow = {
      cache_write_5m_tokens: number | bigint | null;
      cache_write_1h_tokens: number | bigint | null;
      cost_usd_estimated: number | null;
    };
    const usageRows = await db.prisma.client.$queryRawUnsafe<CostRow[]>(
      `SELECT cache_write_5m_tokens, cache_write_1h_tokens,
              cost_usd_estimated
       FROM token_usage WHERE session_id = $1`,
      "evidence-empty-series"
    );
    const eventRows = await db.prisma.client.$queryRawUnsafe<CostRow[]>(
      `SELECT cache_write_5m_tokens, cache_write_1h_tokens,
              cost_usd_estimated
       FROM token_events WHERE session_id = $1`,
      "evidence-empty-series"
    );
    assert.equal(usageRows.length, 1);
    assert.equal(eventRows.length, 1, "one fallback event is synthesized");

    for (const row of [...usageRows, ...eventRows]) {
      assert.equal(Number(row.cache_write_5m_tokens), 0);
      assert.equal(Number(row.cache_write_1h_tokens), oneHourTokens);
      assert.ok(Math.abs(Number(row.cost_usd_estimated) - 1.801_82) < 1e-9);
    }
    assert.ok(
      Math.abs((await usageCost(db, "evidence-empty-series")) - 1.801_82) < 1e-9
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("cost-update locator distinguishes two events identical except their TTL split", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.importer.importSession(
      makeSession({
        sessionId: "collide",
        model: "claude-opus-4-5",
        tokensByModel: {
          "claude-opus-4-5": {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 2000,
            cacheWriteTtl: { fiveM: 1000, oneH: 1000 },
          },
        },
        tokenSeries: [],
      }),
      "claude"
    );
    await db.prisma.write(async (client) => {
      await client.$executeRawUnsafe(
        "DELETE FROM token_events WHERE session_id = $1",
        "collide"
      );
      await client.$executeRawUnsafe(
        `INSERT INTO token_events (session_id, model, created_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cache_write_5m_tokens, cache_write_1h_tokens)
         VALUES ($1, $2, $3, 0, 0, 0, 1000, 0, 1000), ($1, $2, $3, 0, 0, 0, 1000, NULL, NULL)`,
        "collide",
        "claude-opus-4-5",
        "2026-01-01T00:00:30.000Z"
      );
      await client.$executeRawUnsafe(
        "UPDATE token_usage SET cost_usd_estimated = NULL WHERE session_id = $1",
        "collide"
      );
    });

    await repriceUnpricedTokenUsage(db.prisma, () => undefined);

    const rows = await db.prisma.client.$queryRawUnsafe<
      {
        cache_write_1h_tokens: number | bigint | null;
        cost_usd_estimated: number | null;
      }[]
    >(
      "SELECT cache_write_1h_tokens, cost_usd_estimated FROM token_events WHERE session_id = $1 ORDER BY cache_write_1h_tokens IS NULL",
      "collide"
    );
    assert.equal(rows.length, 2);
    const oneHourRow = rows[0];
    const absentRow = rows[1];
    assert.equal(Number(oneHourRow.cache_write_1h_tokens), 1000);
    assert.equal(absentRow.cache_write_1h_tokens, null);
    assert.ok(oneHourRow.cost_usd_estimated !== null);
    assert.ok(absentRow.cost_usd_estimated !== null);
    assert.ok(
      (oneHourRow.cost_usd_estimated ?? 0) > (absentRow.cost_usd_estimated ?? 0)
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
