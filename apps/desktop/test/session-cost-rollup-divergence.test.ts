import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { importPhaseDerivedRollups } from "../src/main/database/write-core-import-phases-rollups.js";
import { makeSession } from "./normalized-session-test-utils.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-08-22T12:00:00.000Z";
const SESSION_ID = "iss-7776-cost-rollup";

const TOKEN_COST_USD = 0.017_536_25;
const WEB_SEARCH_COST_USD = 0.03;
const TOTAL_COST_USD = 0.047_536_25;

const seedSession = (): NormalizedSession =>
  makeSession({
    sessionId: SESSION_ID,
    model: "claude-opus-4-5",
    startedAt: NOW,
    endedAt: "2026-08-22T12:05:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    tokensByModel: {
      "claude-opus-4-5": {
        input: 1000,
        output: 500,
        cacheRead: 10,
        cacheWrite: 5,
      },
    },
    messageTimestamps: ["2026-08-22T12:00:30.000Z"],
    usageExtras: {
      service_tiers: [],
      speeds: [],
      inference_geos: [],
      reasoning_output_tokens: 0,
      web_search_requests: 3,
    },
  });

async function openStore(dir: string): Promise<SqliteDb> {
  return await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
    log: () => {},
  });
}

async function sessionCost(db: SqliteDb): Promise<number | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { cost_usd_estimated: number | null }[]
  >("SELECT cost_usd_estimated FROM sessions WHERE id = $1", SESSION_ID);
  const value = rows[0]?.cost_usd_estimated;
  return value == null ? null : Number(value);
}

async function analyticsCost(db: SqliteDb): Promise<number | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { est_cost: number | null }[]
  >("SELECT est_cost FROM session_analytics WHERE session_id = $1", SESSION_ID);
  const value = rows[0]?.est_cost;
  return value == null ? null : Number(value);
}

async function runDerivedRollupPhase(
  db: SqliteDb,
  session: NormalizedSession
): Promise<void> {
  await db.prisma.write((client) =>
    client.$transaction((tx) =>
      importPhaseDerivedRollups(
        tx,
        { session, now: NOW, log: () => undefined },
        async () => {}
      )
    )
  );
}

const near = (a: number | null, b: number): boolean =>
  a !== null && Math.abs(a - b) < 1e-9;

describe("ISS-7776 session cost rollup convergence", () => {
  test("the derived-rollup phase refreshes BOTH session totals from the same rows", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7776-converge-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");

      assert.ok(
        near(await sessionCost(db), TOTAL_COST_USD),
        `seed must price tokens + web search, got ${await sessionCost(db)}`
      );
      assert.ok(near(await analyticsCost(db), TOTAL_COST_USD));
      assert.ok(
        Math.abs(TOTAL_COST_USD - TOKEN_COST_USD - WEB_SEARCH_COST_USD) < 1e-12,
        "the seed's web-search line item must be a real component of the total"
      );

      await db.run(
        "UPDATE sessions SET metadata = json_remove(metadata, '$.usageExtras.web_search_requests') WHERE id = $1",
        SESSION_ID
      );
      await runDerivedRollupPhase(db, session);

      assert.ok(
        near(await analyticsCost(db), TOKEN_COST_USD),
        `analytics est_cost should drop the line item, got ${await analyticsCost(db)}`
      );
      assert.ok(
        near(await sessionCost(db), TOKEN_COST_USD),
        `authoritative total should drop it too, got ${await sessionCost(db)}`
      );
      assert.equal(await sessionCost(db), await analyticsCost(db));
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a second identical import moves neither total", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7776-idempotent-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");
      const firstSession = await sessionCost(db);
      const firstAnalytics = await analyticsCost(db);
      assert.ok(near(firstSession, TOTAL_COST_USD));
      assert.equal(firstSession, firstAnalytics);

      await db.importer.importSession(seedSession(), "claude");
      assert.equal(await sessionCost(db), firstSession);
      assert.equal(await analyticsCost(db), firstAnalytics);

      await runDerivedRollupPhase(db, session);
      assert.equal(await sessionCost(db), firstSession);
      assert.equal(await analyticsCost(db), firstAnalytics);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an unpriced token_usage window leaves the authoritative total alone", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7776-unpriced-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");
      assert.ok(near(await sessionCost(db), TOTAL_COST_USD));

      await db.run(
        "UPDATE token_usage SET cost_usd_estimated = NULL WHERE session_id = $1",
        SESSION_ID
      );
      const unpricedRows = await db.prisma.client.$queryRawUnsafe<
        { total: number; priced: number }[]
      >(
        "SELECT COUNT(*) AS total, COUNT(cost_usd_estimated) AS priced FROM token_usage WHERE session_id = $1",
        SESSION_ID
      );
      assert.ok(
        Number(unpricedRows[0]?.total ?? 0) > 0,
        "the window needs token_usage rows to exist"
      );
      assert.equal(Number(unpricedRows[0]?.priced ?? -1), 0);

      await runDerivedRollupPhase(db, session);

      assert.ok(
        near(await sessionCost(db), TOTAL_COST_USD),
        `unpriced rows must not rewrite the total, got ${await sessionCost(db)}`
      );
      assert.ok(
        !near(await sessionCost(db), WEB_SEARCH_COST_USD),
        "the web-search line item alone is not a session total"
      );
      assert.equal(
        await analyticsCost(db),
        null,
        `an unpriced window must read unknown, got ${await analyticsCost(db)}`
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a session with no token_usage rows at all still gets its line-item total", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7776-no-rows-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");
      await db.run("DELETE FROM token_usage WHERE session_id = $1", SESSION_ID);
      await db.run(
        "UPDATE sessions SET cost_usd_estimated = 999 WHERE id = $1",
        SESSION_ID
      );

      await runDerivedRollupPhase(db, session);

      assert.ok(
        near(await sessionCost(db), WEB_SEARCH_COST_USD),
        `zero rows must still refresh to the line item, got ${await sessionCost(db)}`
      );
      assert.equal(await sessionCost(db), await analyticsCost(db));
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a partially priced session keeps its unknown rather than a partial sum", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7776-partial-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");
      await db.run(
        `INSERT INTO token_usage
           (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
         VALUES ($1, 'totally-made-up-model-xyz', 4000, 0, 0, 0, $2)`,
        SESSION_ID,
        NOW
      );
      await db.run(
        "UPDATE sessions SET cost_usd_estimated = NULL WHERE id = $1",
        SESSION_ID
      );

      await runDerivedRollupPhase(db, session);

      assert.equal(
        await sessionCost(db),
        null,
        `a partial sum must not become the stored total, got ${await sessionCost(db)}`
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a partially priced session keeps a preexisting total instead of rewriting it", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7776-partial-stale-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");
      assert.ok(
        near(await sessionCost(db), TOTAL_COST_USD),
        "the fixture must start with a stored total for this case to mean anything"
      );
      await db.run(
        `INSERT INTO token_usage
           (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
         VALUES ($1, 'totally-made-up-model-xyz', 4000, 0, 0, 0, $2)`,
        SESSION_ID,
        NOW
      );

      await runDerivedRollupPhase(db, session);

      assert.ok(
        near(await sessionCost(db), TOTAL_COST_USD),
        `a partial window must leave the preexisting total alone, got ${await sessionCost(db)}`
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-7820 est_cost can say unknown", () => {
  test("a genuinely-zero window reads 0 where an unpriced one reads null", async () => {
    const dir = await mkdtemp(
      path.join(os.tmpdir(), "iss7820-zero-vs-unknown-")
    );
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");

      await db.run(
        "UPDATE token_usage SET cost_usd_estimated = 0 WHERE session_id = $1",
        SESSION_ID
      );
      await db.run(
        `UPDATE sessions
         SET metadata = json_remove(metadata, '$.usageExtras.web_search_requests')
         WHERE id = $1`,
        SESSION_ID
      );
      await runDerivedRollupPhase(db, session);

      assert.equal(
        await analyticsCost(db),
        0,
        `a fully priced window summing to zero is a real total, got ${await analyticsCost(db)}`
      );
      assert.equal(await sessionCost(db), 0);

      await db.run(
        "UPDATE token_usage SET cost_usd_estimated = NULL WHERE session_id = $1",
        SESSION_ID
      );
      await runDerivedRollupPhase(db, session);

      assert.equal(
        await analyticsCost(db),
        null,
        `an unpriced window must not report a cost, got ${await analyticsCost(db)}`
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a partially priced window reads null rather than the priced subset's sum", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7820-partial-"));
    const db = await openStore(dir);
    const session = seedSession();
    try {
      await db.importer.importSession(session, "claude");
      assert.ok(
        near(await analyticsCost(db), TOTAL_COST_USD),
        `the fixture must start fully priced, got ${await analyticsCost(db)}`
      );

      await db.run(
        `INSERT INTO token_usage
           (session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
         VALUES ($1, 'totally-made-up-model-xyz', 4000, 0, 0, 0, $2)`,
        SESSION_ID,
        NOW
      );

      await runDerivedRollupPhase(db, session);

      assert.equal(
        await analyticsCost(db),
        null,
        `a partial sum is not a total, got ${await analyticsCost(db)}`
      );
      assert.ok(
        near(await sessionCost(db), TOTAL_COST_USD),
        `the authoritative total must survive, got ${await sessionCost(db)}`
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
