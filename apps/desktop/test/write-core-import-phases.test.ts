import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WEB_SEARCH_COST_PER_REQUEST_USD } from "@repo/cost/harness-cost-parity";
import { describe, test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { importPhaseDerivedRollups } from "../src/main/database/write-core-import-phases-rollups.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-08-22T12:00:00.000Z";
const MISSING_AGENT_ID = "iss-7578-missing-agent";
const DROPPED_AGENT_REPORT = /dropped 1 agent_id/;
const PRICED_MODEL = "claude-opus-4-5";
const SECOND_PRICED_MODEL = "claude-sonnet-4-5";
const WEB_SEARCH_REQUESTS = 3;
const WEB_SEARCH_REQUESTS_REPARSED = 5;
const PARTIALLY_PRICED_REPORT =
  /session_cost_rollup .*1 of 2 token_usage rows priced/;

describe("ISS-7578 write-core import phases", () => {
  test("the derived rollup replaces component usage and reports dropped agent references", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "write-core-phases-"));
    const messages: string[] = [];
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
      log: (message) => messages.push(message),
    });
    const session = makeSession({
      sessionId: "iss-7578-derived-rollup",
      startedAt: NOW,
      endedAt: "2026-08-22T12:05:00.000Z",
      toolUses: [
        {
          id: "toolu_iss_7578",
          providerToolUseId: "toolu_iss_7578",
          name: "Read",
          kind: "builtin",
          timestamp: "2026-08-22T12:00:01.000Z",
        },
      ],
    });

    try {
      await db.importer.importSession(session, "claude");
      await db.run(
        "DELETE FROM agent_component_invocations WHERE session_id = $1",
        session.sessionId
      );
      await db.run(
        "UPDATE events SET agent_id = $1 WHERE session_id = $2 AND tool_name IS NOT NULL",
        MISSING_AGENT_ID,
        session.sessionId
      );
      await db.run(
        `INSERT INTO agent_component_session_usage
           (session_id, component_kind, component_key)
         VALUES ($1, 'skill', 'stale-skill')`,
        session.sessionId
      );
      messages.length = 0;

      const ctx = {
        session,
        now: NOW,
        log: (message: string) => messages.push(message),
      };
      await db.prisma.write((client) =>
        client.$transaction((tx) =>
          importPhaseDerivedRollups(tx, ctx, async () => {})
        )
      );

      const usage = await db.prisma.client.$queryRawUnsafe<
        Array<{ component_kind: string; component_key: string }>
      >(
        `SELECT component_kind, component_key
           FROM agent_component_session_usage
          WHERE session_id = $1
          ORDER BY component_kind, component_key`,
        session.sessionId
      );
      assert.deepEqual(usage, [
        { component_kind: "tool", component_key: "Read" },
      ]);
      assert.equal(messages.length, 1);
      assert.match(messages[0] ?? "", DROPPED_AGENT_REPORT);
      assert.match(messages[0] ?? "", new RegExp(MISSING_AGENT_ID));
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the derived rollup recomputes the session cost total, not only the analytics one", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "write-core-cost-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    const session = makeSession({
      sessionId: "cost-rollup-agreement",
      model: PRICED_MODEL,
      startedAt: NOW,
      endedAt: "2026-08-22T12:05:00.000Z",
      tokensByModel: {
        [PRICED_MODEL]: {
          input: 1000,
          output: 500,
          cacheRead: 10,
          cacheWrite: 5,
        },
      },
      usageExtras: {
        service_tiers: [],
        speeds: [],
        inference_geos: [],
        reasoning_output_tokens: 0,
        web_search_requests: WEB_SEARCH_REQUESTS,
      },
    });

    try {
      await db.importer.importSession(session, "claude");
      const tokenCostUsd = await readTokenUsageCost(db, session.sessionId);
      const seeded = await readCostTotals(db, session.sessionId);

      assert.equal(
        seeded.sessionCostUsd,
        seeded.analyticsCostUsd,
        "the seeded import already disagreed with itself"
      );
      assert.equal(
        seeded.sessionCostUsd,
        tokenCostUsd + WEB_SEARCH_REQUESTS * WEB_SEARCH_COST_PER_REQUEST_USD,
        "the seed carried no web-search line item, so this case cannot observe it being dropped"
      );

      await db.run(
        "UPDATE sessions SET metadata = json_remove(metadata, '$.usageExtras.web_search_requests') WHERE id = $1",
        session.sessionId
      );

      assert.deepEqual(
        await runDerivedRollups(db, session),
        [],
        "the derived rollup reported a dropped reference this fixture should not produce"
      );

      const healed = await readCostTotals(db, session.sessionId);
      assert.equal(
        healed.sessionCostUsd,
        healed.analyticsCostUsd,
        "the derived-rollup phase left the authoritative session cost stale beside a recomputed analytics cost — the two columns now report different totals for one session"
      );
      assert.equal(
        healed.sessionCostUsd,
        tokenCostUsd,
        "the recomputed total did not drop the web-search line item the metadata no longer reports"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the derived rollup leaves the session cost alone when the token rows are unpriced", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "write-core-unpriced-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    const session = makeSession({
      sessionId: "cost-rollup-unpriced",
      model: PRICED_MODEL,
      startedAt: NOW,
      endedAt: "2026-08-22T12:05:00.000Z",
      tokensByModel: {
        [PRICED_MODEL]: {
          input: 1000,
          output: 500,
          cacheRead: 10,
          cacheWrite: 5,
        },
      },
      usageExtras: {
        service_tiers: [],
        speeds: [],
        inference_geos: [],
        reasoning_output_tokens: 0,
        web_search_requests: WEB_SEARCH_REQUESTS,
      },
    });

    try {
      await db.importer.importSession(session, "claude");
      const seeded = await readCostTotals(db, session.sessionId);
      const webSearchOnlyUsd =
        WEB_SEARCH_REQUESTS * WEB_SEARCH_COST_PER_REQUEST_USD;

      assert.ok(
        (seeded.sessionCostUsd ?? 0) > webSearchOnlyUsd,
        "the seeded session cost no more than its web-search line item, so a collapse to that line item alone could not be observed"
      );

      await db.run(
        "UPDATE token_usage SET cost_usd_estimated = NULL, cost_source = NULL WHERE session_id = $1",
        session.sessionId
      );

      assert.deepEqual(
        await runDerivedRollups(db, session),
        [],
        "the derived rollup reported a dropped reference this fixture should not produce"
      );

      assert.equal(
        (await readCostTotals(db, session.sessionId)).sessionCostUsd,
        seeded.sessionCostUsd,
        "the derived rollup overwrote the authoritative session cost from unpriced rows, reporting the web-search line item alone as the session's whole cost"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the derived rollup leaves the session cost alone when only some token rows are priced", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "write-core-partial-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    const session = makeSession({
      sessionId: "cost-rollup-partially-priced",
      model: PRICED_MODEL,
      startedAt: NOW,
      endedAt: "2026-08-22T12:05:00.000Z",
      tokensByModel: {
        [PRICED_MODEL]: {
          input: 1000,
          output: 500,
          cacheRead: 10,
          cacheWrite: 5,
        },
        [SECOND_PRICED_MODEL]: {
          input: 4000,
          output: 2000,
          cacheRead: 40,
          cacheWrite: 20,
        },
      },
      usageExtras: {
        service_tiers: [],
        speeds: [],
        inference_geos: [],
        reasoning_output_tokens: 0,
        web_search_requests: WEB_SEARCH_REQUESTS,
      },
    });

    try {
      await db.importer.importSession(session, "claude");
      const seeded = await readCostTotals(db, session.sessionId);
      const fullTokenCostUsd = await readTokenUsageCost(db, session.sessionId);

      assert.deepEqual(
        await readTokenUsagePricingCounts(db, session.sessionId),
        { usageRows: 2, pricedRows: 2 },
        "the seed did not import two priced token_usage rows, so a mixture cannot be constructed from it"
      );

      await db.run(
        "UPDATE token_usage SET cost_usd_estimated = NULL, cost_source = NULL WHERE session_id = $1 AND model = $2",
        session.sessionId,
        SECOND_PRICED_MODEL
      );

      const partialTokenCostUsd = await readTokenUsageCost(
        db,
        session.sessionId
      );
      assert.ok(
        partialTokenCostUsd < fullTokenCostUsd,
        "the unpriced row carried no cost, so a rollup over the remaining priced rows could not be observed undercounting"
      );

      const reported = await runDerivedRollups(db, session);

      assert.equal(
        (await readCostTotals(db, session.sessionId)).sessionCostUsd,
        seeded.sessionCostUsd,
        "the derived rollup overwrote the authoritative session cost from a partially priced population, reporting one model's spend as the two-model session's whole cost"
      );
      assert.equal(reported.length, 1);
      assert.match(reported[0] ?? "", PARTIALLY_PRICED_REPORT);
      assert.match(reported[0] ?? "", new RegExp(session.sessionId));
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the derived rollup still computes a web-search-only session's cost with no token rows", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "write-core-websearch-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    const session = makeSession({
      sessionId: "cost-rollup-web-search-only",
      model: PRICED_MODEL,
      startedAt: NOW,
      endedAt: "2026-08-22T12:05:00.000Z",
      tokensByModel: {},
      usageExtras: {
        service_tiers: [],
        speeds: [],
        inference_geos: [],
        reasoning_output_tokens: 0,
        web_search_requests: WEB_SEARCH_REQUESTS,
      },
    });

    try {
      await db.importer.importSession(session, "claude");

      assert.deepEqual(
        await readTokenUsagePricingCounts(db, session.sessionId),
        { usageRows: 0, pricedRows: 0 },
        "the fixture imported token_usage rows, so it is not the zero-row branch"
      );
      assert.equal(
        (await readCostTotals(db, session.sessionId)).sessionCostUsd,
        WEB_SEARCH_REQUESTS * WEB_SEARCH_COST_PER_REQUEST_USD,
        "the seeded session cost was not its web-search line item alone"
      );

      await db.run(
        "UPDATE sessions SET metadata = json_set(metadata, '$.usageExtras.web_search_requests', $2) WHERE id = $1",
        session.sessionId,
        WEB_SEARCH_REQUESTS_REPARSED
      );

      assert.deepEqual(
        await runDerivedRollups(db, session),
        [],
        "the derived rollup reported a dropped reference this fixture should not produce"
      );

      const healed = await readCostTotals(db, session.sessionId);
      assert.equal(
        healed.sessionCostUsd,
        WEB_SEARCH_REQUESTS_REPARSED * WEB_SEARCH_COST_PER_REQUEST_USD,
        "the derived rollup skipped a session with no token_usage rows, leaving a web-search-only session's authoritative cost stale"
      );
      assert.equal(
        healed.sessionCostUsd,
        healed.analyticsCostUsd,
        "the two cost columns disagree for a session whose whole cost is its web-search line item"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("ISS-5801: an invocation-set change advances the sync watermark even when session data is unchanged", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "write-core-watermark-"));
    let clock = NOW;
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.sqlite"),
      detectBillingMode: () => "metered_api",
      now: () => clock,
    });
    const session = makeSession({
      sessionId: "iss-5801-watermark",
      startedAt: NOW,
      endedAt: "2026-08-22T12:05:00.000Z",
      toolUses: [
        {
          id: "toolu_iss_5801",
          providerToolUseId: "toolu_iss_5801",
          name: "Read",
          kind: "builtin",
          timestamp: "2026-08-22T12:00:01.000Z",
        },
      ],
    });
    const readUpdatedAt = async () => {
      const rows = await db.prisma.client.$queryRawUnsafe<
        Array<{ updated_at: string }>
      >("SELECT updated_at FROM sessions WHERE id = $1", session.sessionId);
      return rows[0]?.updated_at;
    };

    try {
      await db.importer.importSession(session, "claude");
      await db.run(
        "DELETE FROM agent_component_invocations WHERE session_id = $1",
        session.sessionId
      );
      clock = "2026-08-22T13:00:00.000Z";
      await db.importer.importSession(session, "claude");
      assert.equal(
        await readUpdatedAt(),
        clock,
        "the invocation-set change did not advance the sync watermark — a withheld parent would stay behind the cursor while its children queue"
      );

      clock = "2026-08-22T14:00:00.000Z";
      await db.importer.importSession(session, "claude");
      assert.equal(
        await readUpdatedAt(),
        "2026-08-22T13:00:00.000Z",
        "a byte-identical re-derivation bumped the watermark — every re-import would re-sync the whole corpus"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

async function runDerivedRollups(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  session: Parameters<typeof db.importer.importSession>[0]
): Promise<string[]> {
  const reported: string[] = [];
  await db.prisma.write((client) =>
    client.$transaction((tx) =>
      importPhaseDerivedRollups(
        tx,
        { session, now: NOW, log: (message) => reported.push(message) },
        async () => {}
      )
    )
  );
  return reported;
}

async function readTokenUsageCost(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ cost_usd: number | null }>
  >(
    "SELECT COALESCE(SUM(cost_usd_estimated), 0) AS cost_usd FROM token_usage WHERE session_id = $1",
    sessionId
  );
  return Number(rows[0]?.cost_usd ?? 0);
}

async function readTokenUsagePricingCounts(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string
): Promise<{ usageRows: number; pricedRows: number }> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ usage_rows: number | bigint; priced_rows: number | bigint }>
  >(
    `SELECT COUNT(*) AS usage_rows, COUNT(cost_usd_estimated) AS priced_rows
       FROM token_usage
      WHERE session_id = $1`,
    sessionId
  );
  return {
    usageRows: Number(rows[0]?.usage_rows ?? 0),
    pricedRows: Number(rows[0]?.priced_rows ?? 0),
  };
}

async function readCostTotals(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sessionId: string
): Promise<{ sessionCostUsd: number | null; analyticsCostUsd: number | null }> {
  const sessions = await db.prisma.client.$queryRawUnsafe<
    Array<{ cost_usd_estimated: number | null }>
  >("SELECT cost_usd_estimated FROM sessions WHERE id = $1", sessionId);
  const analytics = await db.prisma.client.$queryRawUnsafe<
    Array<{ est_cost: number | null }>
  >("SELECT est_cost FROM session_analytics WHERE session_id = $1", sessionId);
  return {
    sessionCostUsd: sessions[0]?.cost_usd_estimated ?? null,
    analyticsCostUsd: analytics[0]?.est_cost ?? null,
  };
}
