import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { computeTokenCost } from "@repo/cost/genai-cost";
import { test } from "vitest";
import { Harness } from "../src/main/collectors/types.js";
import { startBootMaintenance } from "../src/main/database/boot-maintenance.js";
import { healFallbackCostSourceStamps } from "../src/main/database/cost-source-provenance-heal.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { repriceUnpricedTokenUsage } from "../src/main/database/token-cost-maintenance.js";
import { updateTokenUsageCost } from "../src/main/database/token-cost-writes.js";
import { ModelPricingSource } from "../src/main/model-pricing/model-pricing-fixture.js";
import { makeSession } from "./normalized-session-test-utils.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const DB_NOW = "2026-06-21T12:00:00.000Z";

const UNPRICED_MODEL = "synthetic-unpriced-model-x1";

const UNPRICED_MODEL_2 = "synthetic-unpriced-model-x2";

const LIBRARY_PRICED_MODEL = "claude-haiku-4-5-20251001";

const COUNTS = {
  input: 1_000_000,
  output: 200_000,
  cacheRead: 0,
  cacheWrite: 0,
} as const;

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fallback-provenance-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => DB_NOW,
  });
  return { db, dir };
}

function assertLibraryCannotPrice(model: string): void {
  const lib = computeTokenCost({
    model,
    inputTokens: COUNTS.input,
    outputTokens: COUNTS.output,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  // biome-ignore lint/suspicious/noMisplacedAssertion: helper called from test blocks
  assert.equal(
    lib.priced,
    false,
    `premise broken: genai-prices now prices "${model}" (reason ${lib.reason}), so this case no longer exercises the fallback tier`
  );
}

function assertLibraryPrices(model: string): void {
  const lib = computeTokenCost({
    model,
    inputTokens: COUNTS.input,
    outputTokens: COUNTS.output,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  // biome-ignore lint/suspicious/noMisplacedAssertion: helper called from test blocks
  assert.equal(
    lib.priced,
    true,
    `premise broken: genai-prices can no longer price "${model}" (reason ${lib.reason}), so this case no longer proves a library-priced stamp`
  );
}

async function usageRows(
  db: SqliteDb,
  sessionId: string
): Promise<
  { model: string; cost_source: string | null; cost: number | null }[]
> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    {
      model: string;
      cost_source: string | null;
      cost_usd_estimated: number | null;
    }[]
  >(
    "SELECT model, cost_source, cost_usd_estimated FROM token_usage WHERE session_id = $1 ORDER BY model ASC",
    sessionId
  );
  return rows.map((r) => ({
    model: r.model,
    cost_source: r.cost_source,
    cost: r.cost_usd_estimated == null ? null : Number(r.cost_usd_estimated),
  }));
}

async function eventSources(
  db: SqliteDb,
  sessionId: string
): Promise<string[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { cost_source: string | null }[]
  >(
    "SELECT DISTINCT cost_source FROM token_events WHERE session_id = $1 ORDER BY cost_source ASC",
    sessionId
  );
  return rows.map((r) => r.cost_source ?? "<null>");
}

async function sessionSource(
  db: SqliteDb,
  sessionId: string
): Promise<string | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { cost_source: string | null }[]
  >("SELECT cost_source FROM sessions WHERE id = $1", sessionId);
  return rows[0]?.cost_source ?? null;
}

async function stampAsPreFix(db: SqliteDb, sessionId: string): Promise<void> {
  for (const table of ["token_usage", "token_events"]) {
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        `UPDATE ${table} SET cost_source = $1 WHERE session_id = $2`,
        ModelPricingSource.GenaiPricesV1,
        sessionId
      )
    );
  }
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      "UPDATE sessions SET cost_source = $1 WHERE id = $2",
      ModelPricingSource.GenaiPricesV1,
      sessionId
    )
  );
}

function sessionOnModels(sessionId: string, models: string[]) {
  return makeSession({
    sessionId,
    model: models[0],
    tokensByModel: Object.fromEntries(
      models.map((m) => [
        m,
        {
          input: COUNTS.input,
          output: COUNTS.output,
          cacheRead: COUNTS.cacheRead,
          cacheWrite: COUNTS.cacheWrite,
        },
      ])
    ),
    tokenSeries: models.map((m, i) => ({
      timestamp: `2026-06-20T08:0${i}:00.000Z`,
      model: m,
      input: COUNTS.input,
      output: COUNTS.output,
      cacheRead: COUNTS.cacheRead,
      cacheWrite: COUNTS.cacheWrite,
    })),
  });
}

test("ISS-7762: a fallback-tier price persists as fallback_tier_v1, never as the library source", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-fallback-priced";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL]),
      Harness.Claude
    );

    const usage = await usageRows(db, sessionId);
    assert.equal(usage.length, 1, "expected one token_usage row");
    assert.ok(
      usage[0].cost !== null && usage[0].cost > 0,
      `fallback row must still carry a cost (got ${usage[0].cost})`
    );
    assert.equal(
      usage[0].cost_source,
      ModelPricingSource.FallbackTierV1,
      `token_usage.cost_source must record the fallback floor, not a rate the library never supplied (got ${usage[0].cost_source})`
    );
    assert.deepEqual(
      await eventSources(db, sessionId),
      [ModelPricingSource.FallbackTierV1],
      "token_events must carry the same provenance as token_usage for the same estimate"
    );
    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.FallbackTierV1,
      "sessions.cost_source must not claim a library-confirmed rate"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: a library-priced model still persists as genai_prices_v1", async () => {
  assertLibraryPrices(LIBRARY_PRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-library-priced";
    await db.importer.importSession(
      sessionOnModels(sessionId, [LIBRARY_PRICED_MODEL]),
      Harness.Claude
    );

    const usage = await usageRows(db, sessionId);
    assert.equal(usage.length, 1, "expected one token_usage row");
    assert.equal(
      usage[0].cost_source,
      ModelPricingSource.GenaiPricesV1,
      `a model the library CAN price must keep the library stamp (got ${usage[0].cost_source})`
    );
    assert.deepEqual(
      await eventSources(db, sessionId),
      [ModelPricingSource.GenaiPricesV1],
      "token_events must carry the library stamp for a library-priced model"
    );
    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.GenaiPricesV1,
      "a wholly library-priced session keeps the library stamp"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: one library-priced model does not launder a session that is part fallback floor", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  assertLibraryPrices(LIBRARY_PRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-mixed-provenance";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL, LIBRARY_PRICED_MODEL]),
      Harness.Claude
    );

    const usage = await usageRows(db, sessionId);
    const bySource = new Map(usage.map((r) => [r.model, r.cost_source]));
    assert.equal(
      bySource.get(UNPRICED_MODEL),
      ModelPricingSource.FallbackTierV1,
      "the unpriced model's row must be stamped fallback"
    );
    assert.equal(
      bySource.get(LIBRARY_PRICED_MODEL),
      ModelPricingSource.GenaiPricesV1,
      "the library-priced model's row must be stamped genai"
    );

    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.FallbackTierV1,
      "a session mixing a fallback floor with a verified rate is not a library-priced session"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the BATCH session rollup applies the same weakest-wins precedence as the per-session one", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  assertLibraryPrices(LIBRARY_PRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-batch-rollup";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL, LIBRARY_PRICED_MODEL]),
      Harness.Claude
    );

    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE token_usage SET cost_usd_estimated = NULL, cost_source = NULL WHERE session_id = $1 AND model = $2",
        sessionId,
        LIBRARY_PRICED_MODEL
      )
    );
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sessions SET cost_source = NULL WHERE id = $1",
        sessionId
      )
    );

    await repriceUnpricedTokenUsage(db.prisma, () => undefined);

    const usage = await usageRows(db, sessionId);
    const bySource = new Map(usage.map((r) => [r.model, r.cost_source]));
    assert.equal(
      bySource.get(LIBRARY_PRICED_MODEL),
      ModelPricingSource.GenaiPricesV1,
      "reprice must restore the library stamp on the row it re-priced"
    );
    assert.equal(
      bySource.get(UNPRICED_MODEL),
      ModelPricingSource.FallbackTierV1,
      "the fallback row must be left stamped fallback"
    );
    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.FallbackTierV1,
      "the batch rollup must fold to the weakest provenance, exactly as the per-session rollup does"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the boot heal re-stamps pre-fix rows without moving a single cost", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-prefix-rows";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL]),
      Harness.Claude
    );

    const costBefore = (await usageRows(db, sessionId))[0].cost;
    await stampAsPreFix(db, sessionId);

    await healFallbackCostSourceStamps(db.prisma, () => undefined);

    const healed = await usageRows(db, sessionId);
    assert.equal(
      healed[0].cost_source,
      ModelPricingSource.FallbackTierV1,
      "the heal must correct a pre-fix token_usage stamp"
    );
    assert.deepEqual(
      await eventSources(db, sessionId),
      [ModelPricingSource.FallbackTierV1],
      "the heal must correct pre-fix token_events stamps too"
    );
    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.FallbackTierV1,
      "the heal must re-roll the stale session-level stamp"
    );
    assert.equal(
      healed[0].cost,
      costBefore,
      `the heal must not move a cost (was ${costBefore}, now ${healed[0].cost})`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the boot heal leaves a genuinely library-priced row alone", async () => {
  assertLibraryPrices(LIBRARY_PRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-library-untouched";
    await db.importer.importSession(
      sessionOnModels(sessionId, [LIBRARY_PRICED_MODEL]),
      Harness.Claude
    );

    await healFallbackCostSourceStamps(db.prisma, () => undefined);

    assert.equal(
      (await usageRows(db, sessionId))[0].cost_source,
      ModelPricingSource.GenaiPricesV1,
      "a library-priced row must NOT be re-stamped as a fallback floor"
    );
    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.GenaiPricesV1,
      "a wholly library-priced session must keep the library stamp through the heal"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: a row the engine refuses entirely persists cost_source NULL, not a fabricated stamp", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-unpriceable";
    await db.importer.importSession(
      sessionOnModels(sessionId, [LIBRARY_PRICED_MODEL]),
      Harness.Claude
    );

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        updateTokenUsageCost(
          tx,
          sessionId,
          LIBRARY_PRICED_MODEL,
          undefined,
          "2026-06-20T08:00:00.000Z"
        )
      )
    );

    const [row] = await usageRows(db, sessionId);
    assert.equal(
      row.cost_source,
      null,
      `an unpriced row must carry NO provenance, not a guessed one (got ${row.cost_source})`
    );
    assert.equal(row.cost, null, "an unpriced row must carry no cost");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the boot-maintenance chain actually runs the provenance heal", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-boot-wired";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL]),
      Harness.Claude
    );
    await stampAsPreFix(db, sessionId);

    await startBootMaintenance(db.prisma, () => undefined);

    assert.equal(
      (await usageRows(db, sessionId))[0].cost_source,
      ModelPricingSource.FallbackTierV1,
      "the boot chain must run the provenance heal"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the heal is idempotent — a second run changes nothing", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-idempotent";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL]),
      Harness.Claude
    );
    await stampAsPreFix(db, sessionId);

    await healFallbackCostSourceStamps(db.prisma, () => undefined);
    const afterFirst = await usageRows(db, sessionId);
    const sessionAfterFirst = await sessionSource(db, sessionId);

    const logs: string[] = [];
    await healFallbackCostSourceStamps(db.prisma, (m) => logs.push(m));

    assert.deepEqual(
      await usageRows(db, sessionId),
      afterFirst,
      "a second heal must leave the rows byte-for-byte as the first left them"
    );
    assert.equal(
      await sessionSource(db, sessionId),
      sessionAfterFirst,
      "a second heal must not disturb the session stamp"
    );
    assert.deepEqual(
      logs,
      [],
      `a converged heal must do no work and log nothing; got ${JSON.stringify(logs)}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the heal corrects every fallback model across every session, in chunks", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  assertLibraryCannotPrice(UNPRICED_MODEL_2);
  assertLibraryPrices(LIBRARY_PRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionIds = ["sess-fan-a", "sess-fan-b", "sess-fan-c"];
    for (const sessionId of sessionIds) {
      await db.importer.importSession(
        sessionOnModels(sessionId, [
          UNPRICED_MODEL,
          UNPRICED_MODEL_2,
          LIBRARY_PRICED_MODEL,
        ]),
        Harness.Claude
      );
      await stampAsPreFix(db, sessionId);
    }

    await healFallbackCostSourceStamps(db.prisma, () => undefined, 1);

    for (const sessionId of sessionIds) {
      const bySource = new Map(
        (await usageRows(db, sessionId)).map((r) => [r.model, r.cost_source])
      );
      assert.equal(
        bySource.get(UNPRICED_MODEL),
        ModelPricingSource.FallbackTierV1,
        `${sessionId}: first fallback model must be corrected`
      );
      assert.equal(
        bySource.get(UNPRICED_MODEL_2),
        ModelPricingSource.FallbackTierV1,
        `${sessionId}: the SECOND fallback model must be corrected too — a loop that stops after one model must fail here`
      );
      assert.equal(
        bySource.get(LIBRARY_PRICED_MODEL),
        ModelPricingSource.GenaiPricesV1,
        `${sessionId}: the library-priced model must be left alone`
      );
      assert.equal(
        await sessionSource(db, sessionId),
        ModelPricingSource.FallbackTierV1,
        `${sessionId}: every session in every chunk must be re-rolled`
      );
    }
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the heal re-rolls a HALF-healed session whose rows are already correct", async () => {
  assertLibraryCannotPrice(UNPRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-half-healed";
    await db.importer.importSession(
      sessionOnModels(sessionId, [UNPRICED_MODEL]),
      Harness.Claude
    );

    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sessions SET cost_source = $1 WHERE id = $2",
        ModelPricingSource.GenaiPricesV1,
        sessionId
      )
    );
    assert.deepEqual(
      (await usageRows(db, sessionId)).map((r) => r.cost_source),
      [ModelPricingSource.FallbackTierV1],
      "premise: the fixture's rows must already be healed, so pass 1 has no work"
    );

    const logs: string[] = [];
    await healFallbackCostSourceStamps(db.prisma, (m) => logs.push(m));

    assert.equal(
      await sessionSource(db, sessionId),
      ModelPricingSource.FallbackTierV1,
      "a session left stale by an interrupted heal must be re-rolled on the next boot even though no row needed re-stamping"
    );
    assert.ok(
      logs.some((m) => m.includes("re-stamped 0 fallback-priced model(s)")),
      `pass 2 must have done the work alone; got ${JSON.stringify(logs)}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7762: the heal reports price-table membership drift instead of re-deriving it", async () => {
  assertLibraryPrices(LIBRARY_PRICED_MODEL);
  const { db, dir } = await openTempDb();
  try {
    const driftedSession = "sess-drift-fallback-rows";
    const laterSession = "sess-drift-library-rows";
    for (const sessionId of [driftedSession, laterSession]) {
      await db.importer.importSession(
        sessionOnModels(sessionId, [LIBRARY_PRICED_MODEL]),
        Harness.Claude
      );
    }

    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE token_usage SET cost_source = $1 WHERE session_id = $2",
        ModelPricingSource.FallbackTierV1,
        driftedSession
      )
    );

    const logs: string[] = [];
    await healFallbackCostSourceStamps(db.prisma, (m) => logs.push(m));

    assert.equal(
      (await usageRows(db, laterSession))[0].cost_source,
      ModelPricingSource.GenaiPricesV1,
      "a genai_prices_v1 row must never be re-derived from the current price table"
    );
    assert.ok(
      logs.some(
        (m) =>
          m.includes("price-table membership moved") &&
          m.includes(LIBRARY_PRICED_MODEL)
      ),
      `the heal must name the drifted model rather than converge silently over it; got ${JSON.stringify(logs)}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
