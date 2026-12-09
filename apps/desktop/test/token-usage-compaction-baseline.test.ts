import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { upsertSessionAnalyticsRollup } from "../src/main/database/session-analytics-rollup.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  createSqliteSessionSyncSource,
  getArtifactSessionUsage,
} from "../src/main/database/sync-source.js";
import { repriceUnpricedTokenUsage } from "../src/main/database/token-cost-maintenance.js";
import { estimateTokenCost } from "../src/shared/token-cost.js";
import { ROLLUP_OPTS } from "./rollup-options-test-utils.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-06-21T12:00:00.000Z";

const CURRENT_INPUT = 1000;
const BASELINE_INPUT = 1000;
const EFFECTIVE_COST = 0.01;
const CURRENT_ONLY_COST = 0.005;

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "token-usage-compaction-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  return { db, dir };
}

async function insertSession(db: SqliteDb, id: string): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, harness, started_at, updated_at)
     VALUES ($1, $2, $3, $4, $5)`,
    id,
    "completed",
    "claude_code",
    "2026-06-20T08:00:00.000Z",
    NOW
  );
}

async function insertMeteredSession(db: SqliteDb, id: string): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, harness, started_at, updated_at, billing_mode)
     VALUES ($1, $2, $3, $4, $5, 'api')`,
    id,
    "completed",
    "claude_code",
    "2026-06-20T08:00:00.000Z",
    NOW
  );
}

async function insertCompactedToken(
  db: SqliteDb,
  sessionId: string,
  model: string,
  opts: {
    currentInput: number;
    baselineInput: number;
    cost: number | null;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO token_usage (
       session_id, model,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
       baseline_input, baseline_output, baseline_cache_read, baseline_cache_write,
       created_at, cost_usd_estimated
     )
     VALUES ($1, $2, $3, 0, 0, 0, $4, 0, 0, 0, $5, $6)`,
    sessionId,
    model,
    opts.currentInput,
    opts.baselineInput,
    "2026-06-20T08:00:00.000Z",
    opts.cost
  );
}

async function linkClosedloopArtifact(
  db: SqliteDb,
  sessionId: string,
  slug: string
): Promise<void> {
  const observedAt = "2026-06-20T12:00:00.000Z";
  const artifactId = `artifact-${slug}`;
  await db.run(
    `INSERT INTO artifacts
       (id, identity_key, kind, slug, observed_at, created_at, last_seen_at)
     VALUES ($1, $2, 'closedloop_artifact', $3, $4, $4, $4)`,
    artifactId,
    `cldoc:${slug}`,
    slug,
    observedAt
  );
  await db.run(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, is_primary,
        status, extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, 'referenced', 'test_fixture', '{}', FALSE, 'candidate', 1, $4, $4)`,
    `${sessionId}:${artifactId}:referenced`,
    sessionId,
    artifactId,
    observedAt
  );
}

async function tokenCost(
  db: SqliteDb,
  sessionId: string,
  model: string
): Promise<number | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { cost_usd_estimated: number | null }[]
  >(
    "SELECT cost_usd_estimated FROM token_usage WHERE session_id = $1 AND model = $2",
    sessionId,
    model
  );
  const value = rows[0]?.cost_usd_estimated;
  return value == null ? null : Number(value);
}

async function analytics(
  db: SqliteDb,
  sessionId: string
): Promise<{ estCost: number | null; inputTokens: number | null }> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { est_cost: number | null; input_tokens: number | null }[]
  >(
    "SELECT est_cost, input_tokens FROM session_analytics WHERE session_id = $1",
    sessionId
  );
  const row = rows[0];
  return {
    estCost: row?.est_cost == null ? null : Number(row.est_cost),
    inputTokens: row?.input_tokens == null ? null : Number(row.input_tokens),
  };
}

async function sessionCost(
  db: SqliteDb,
  sessionId: string
): Promise<number | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { cost_usd_estimated: number | null }[]
  >("SELECT cost_usd_estimated FROM sessions WHERE id = $1", sessionId);
  const value = rows[0]?.cost_usd_estimated;
  return value == null ? null : Number(value);
}

test("boot re-pricing prices the effective total (current + baseline) of a compacted row", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-compacted");
    await insertCompactedToken(db, "sess-compacted", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: BASELINE_INPUT,
      cost: null,
    });

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, "sess-compacted", NOW, ROLLUP_OPTS)
      )
    );
    assert.equal((await analytics(db, "sess-compacted")).estCost, null);

    await repriceUnpricedTokenUsage(db.prisma, () => undefined);

    assert.equal(
      await tokenCost(db, "sess-compacted", "claude-opus-4-5"),
      EFFECTIVE_COST
    );
    assert.notEqual(
      await tokenCost(db, "sess-compacted", "claude-opus-4-5"),
      CURRENT_ONLY_COST
    );

    const rolled = await analytics(db, "sess-compacted");
    assert.equal(rolled.estCost, EFFECTIVE_COST);
    assert.equal(await sessionCost(db, "sess-compacted"), EFFECTIVE_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("boot re-pricing repairs an already-costed compacted row and is convergent", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-precosted");
    await insertCompactedToken(db, "sess-precosted", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: BASELINE_INPUT,
      cost: CURRENT_ONLY_COST,
    });

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, "sess-precosted", NOW, ROLLUP_OPTS)
      )
    );
    assert.equal(
      (await analytics(db, "sess-precosted")).estCost,
      CURRENT_ONLY_COST
    );

    await repriceUnpricedTokenUsage(db.prisma, () => undefined);

    assert.equal(
      await tokenCost(db, "sess-precosted", "claude-opus-4-5"),
      EFFECTIVE_COST
    );
    const rolled = await analytics(db, "sess-precosted");
    assert.equal(rolled.estCost, EFFECTIVE_COST);
    assert.equal(await sessionCost(db, "sess-precosted"), EFFECTIVE_COST);

    await repriceUnpricedTokenUsage(db.prisma, () => undefined);
    assert.equal(
      await tokenCost(db, "sess-precosted", "claude-opus-4-5"),
      EFFECTIVE_COST
    );
    assert.equal(
      (await analytics(db, "sess-precosted")).estCost,
      EFFECTIVE_COST
    );
    assert.equal(await sessionCost(db, "sess-precosted"), EFFECTIVE_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("boot re-pricing leaves a correctly-priced non-compacted row untouched", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-healthy");
    await insertCompactedToken(db, "sess-healthy", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: 0,
      cost: CURRENT_ONLY_COST,
    });

    await repriceUnpricedTokenUsage(db.prisma, () => undefined);

    assert.equal(
      await tokenCost(db, "sess-healthy", "claude-opus-4-5"),
      CURRENT_ONLY_COST
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("session_analytics rollup counts the effective (current + baseline) tokens", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-counts");
    await insertCompactedToken(db, "sess-counts", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: BASELINE_INPUT,
      cost: CURRENT_ONLY_COST,
    });

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, "sess-counts", NOW, ROLLUP_OPTS)
      )
    );

    const rolled = await analytics(db, "sess-counts");
    assert.equal(rolled.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("tokenUsageByModel sync projection ships the effective (current + baseline) totals", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-sync");
    await insertCompactedToken(db, "sess-sync", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: BASELINE_INPUT,
      cost: EFFECTIVE_COST,
    });

    const [session] = await loadUsageSessions(db, ["sess-sync"]);
    const perModel = session?.tokenUsageByModel?.[0];
    assert.ok(perModel, "expected a per-model token usage row");

    assert.equal(perModel.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
    assert.notEqual(perModel.inputTokens, CURRENT_INPUT);

    assert.equal(perModel.estimatedCostUsd, EFFECTIVE_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("insights aggregateUsage reprices an unpriced compacted row on the effective (current + baseline) total", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-insights-unpriced");
    await insertCompactedToken(
      db,
      "sess-insights-unpriced",
      "claude-opus-4-5",
      {
        currentInput: CURRENT_INPUT,
        baselineInput: BASELINE_INPUT,
        cost: null,
      }
    );

    const aggregate = await aggregateUsage(db);
    const group = aggregate.tokenGroups.find(
      (g) => g.model === "claude-opus-4-5"
    );
    assert.ok(group, "expected a token group for the compacted model");

    assert.equal(group.estimatedCostUsd, EFFECTIVE_COST);
    assert.notEqual(group.estimatedCostUsd, CURRENT_ONLY_COST);
    assert.equal(group.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("insights aggregateUsage reprices a non-compacted unpriced row on the current-only total", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-insights-plain");
    await insertCompactedToken(db, "sess-insights-plain", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: 0,
      cost: null,
    });

    const aggregate = await aggregateUsage(db);
    const group = aggregate.tokenGroups.find(
      (g) => g.model === "claude-opus-4-5"
    );
    assert.ok(group, "expected a token group for the non-compacted model");
    assert.equal(group.estimatedCostUsd, CURRENT_ONLY_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("unpriced aggregate and artifact fallbacks include the one-hour cache-write premium", async () => {
  const { db, dir } = await openTempDb();
  try {
    const sessionId = "sess-ttl-unpriced";
    const artifactSlug = "FEA-3419-unpriced";
    await insertSession(db, sessionId);
    await insertCompactedToken(db, sessionId, "claude-opus-4-5", {
      currentInput: 0,
      baselineInput: 0,
      cost: null,
    });
    await db.run(
      `UPDATE token_usage
       SET cache_write_tokens = 1000,
           cache_write_5m_tokens = 600,
           cache_write_1h_tokens = 400,
           cost_usd_estimated = NULL
       WHERE session_id = $1`,
      sessionId
    );
    await linkClosedloopArtifact(db, sessionId, artifactSlug);
    const expected = estimateTokenCost({
      model: "claude-opus-4-5",
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 1000,
      cacheWrite1hTokens: 400,
      observedAt: NOW,
    });
    assert.ok(expected);

    const aggregate = await aggregateUsage(db);
    const group = aggregate.tokenGroups.find(
      (entry) => entry.model === "claude-opus-4-5"
    );
    assert.equal(group?.estimatedCostUsd, expected.costUsd);

    const [artifactUsage] = await getArtifactSessionUsage(db.prisma, [
      artifactSlug,
    ]);
    assert.equal(artifactUsage?.estimatedCostUsd, expected.costUsd);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("analytics byRepository reports the effective (current + baseline) tokens for a compacted row", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-analytics-compacted");
    await db.run(
      "UPDATE sessions SET repo_full_name = $1 WHERE id = $2",
      "acme/widgets",
      "sess-analytics-compacted"
    );
    await insertCompactedToken(
      db,
      "sess-analytics-compacted",
      "claude-opus-4-5",
      {
        currentInput: CURRENT_INPUT,
        baselineInput: BASELINE_INPUT,
        cost: null,
      }
    );

    const analyticsAggregate = await aggregateAnalytics(db);
    const repoInputTokens = analyticsAggregate.byRepository.reduce(
      (sum, group) => sum + group.inputTokens,
      0
    );
    assert.equal(repoInputTokens, CURRENT_INPUT + BASELINE_INPUT);
    assert.ok(
      analyticsAggregate.byRepository.some(
        (group) => group.repositoryFullName === "acme/widgets"
      )
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getArtifactSessionUsage reports effective tokens and reprices on the effective total for a compacted row", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-artifact-compacted");
    await insertCompactedToken(
      db,
      "sess-artifact-compacted",
      "claude-opus-4-5",
      {
        currentInput: CURRENT_INPUT,
        baselineInput: BASELINE_INPUT,
        cost: null,
      }
    );
    const artifactSlug = "FEA-3317-compacted-artifact";
    await linkClosedloopArtifact(db, "sess-artifact-compacted", artifactSlug);

    const [usage] = await getArtifactSessionUsage(db.prisma, [artifactSlug]);
    assert.ok(usage, "expected artifact usage for the compacted session");
    assert.equal(usage.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
    assert.equal(usage.estimatedCostUsd, EFFECTIVE_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("non-compacted sessions (default-0 baseline) produce correct token counts", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-non-compacted");
    await db.run(
      `INSERT INTO token_usage (
         session_id, model,
         input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
         created_at, cost_usd_estimated
       )
       VALUES ($1, $2, $3, 0, 0, 0, $4, $5)`,
      "sess-non-compacted",
      "claude-opus-4-5",
      CURRENT_INPUT,
      "2026-06-20T08:00:00.000Z",
      CURRENT_ONLY_COST
    );

    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        upsertSessionAnalyticsRollup(tx, "sess-non-compacted", NOW, ROLLUP_OPTS)
      )
    );
    const snap = await analytics(db, "sess-non-compacted");
    assert.equal(snap.inputTokens, CURRENT_INPUT);
    assert.notEqual(snap.inputTokens, Number.NaN);

    const [session] = await loadUsageSessions(db, ["sess-non-compacted"]);
    const perModel = session?.tokenUsageByModel?.[0];
    assert.ok(perModel, "expected a per-model token usage row");
    assert.equal(perModel.inputTokens, CURRENT_INPUT);
    assert.notEqual(perModel.inputTokens, Number.NaN);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("metered reconciliation rows fold the effective (current + baseline) tokens", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertMeteredSession(db, "sess-metered");
    await insertCompactedToken(db, "sess-metered", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: BASELINE_INPUT,
      cost: EFFECTIVE_COST,
    });

    const rows = await db.loadMeteredUsageRows("2026-06-01T00:00:00.000Z");
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.sessionId, "sess-metered");
    assert.equal(row.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
    assert.notEqual(row.inputTokens, CURRENT_INPUT);
    assert.equal(row.outputTokens, 0);
    assert.equal(row.cacheReadTokens, 0);
    assert.equal(row.cacheWriteTokens, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("metered reconciliation rows are unchanged for a non-compacted session", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertMeteredSession(db, "sess-metered-plain");
    await insertCompactedToken(db, "sess-metered-plain", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: 0,
      cost: CURRENT_ONLY_COST,
    });

    const rows = await db.loadMeteredUsageRows("2026-06-01T00:00:00.000Z");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].inputTokens, CURRENT_INPUT);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("artifact session usage folds the effective (current + baseline) tokens", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-artifact");
    await insertCompactedToken(db, "sess-artifact", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: BASELINE_INPUT,
      cost: EFFECTIVE_COST,
    });
    await linkClosedloopArtifact(db, "sess-artifact", "FEA-3391-artifact");

    const [usage] = await getArtifactSessionUsage(db.prisma, [
      "FEA-3391-artifact",
    ]);
    assert.ok(usage, "expected an artifact usage row");
    assert.equal(usage.sessionCount, 1);
    assert.equal(usage.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
    assert.notEqual(usage.inputTokens, CURRENT_INPUT);
    assert.equal(usage.estimatedCostUsd, EFFECTIVE_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("artifact session usage reprices unpriced rows from the effective total", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-artifact-unpriced");
    await insertCompactedToken(
      db,
      "sess-artifact-unpriced",
      "claude-opus-4-5",
      {
        currentInput: CURRENT_INPUT,
        baselineInput: BASELINE_INPUT,
        cost: null,
      }
    );
    await linkClosedloopArtifact(
      db,
      "sess-artifact-unpriced",
      "FEA-3391-unpriced"
    );

    const [usage] = await getArtifactSessionUsage(db.prisma, [
      "FEA-3391-unpriced",
    ]);
    assert.ok(usage, "expected an artifact usage row");
    assert.equal(usage.inputTokens, CURRENT_INPUT + BASELINE_INPUT);
    assert.equal(usage.estimatedCostUsd, EFFECTIVE_COST);
    assert.notEqual(usage.estimatedCostUsd, CURRENT_ONLY_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("artifact session usage is unchanged for a non-compacted session", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db, "sess-artifact-plain");
    await insertCompactedToken(db, "sess-artifact-plain", "claude-opus-4-5", {
      currentInput: CURRENT_INPUT,
      baselineInput: 0,
      cost: CURRENT_ONLY_COST,
    });
    await linkClosedloopArtifact(db, "sess-artifact-plain", "FEA-3391-plain");

    const [usage] = await getArtifactSessionUsage(db.prisma, [
      "FEA-3391-plain",
    ]);
    assert.ok(usage, "expected an artifact usage row");
    assert.equal(usage.inputTokens, CURRENT_INPUT);
    assert.equal(usage.estimatedCostUsd, CURRENT_ONLY_COST);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function loadUsageSessions(db: SqliteDb, ids: string[]) {
  const source = createSqliteSessionSyncSource(db.prisma);
  if (!source.loadUsageSessions) {
    throw new Error("sqlite sync source must implement loadUsageSessions");
  }
  return await source.loadUsageSessions(ids);
}

async function aggregateUsage(db: SqliteDb) {
  const source = createSqliteSessionSyncSource(db.prisma);
  if (!source.aggregateUsage) {
    throw new Error("sqlite sync source must implement aggregateUsage");
  }
  return await source.aggregateUsage({});
}

async function aggregateAnalytics(db: SqliteDb) {
  const source = createSqliteSessionSyncSource(db.prisma);
  if (!source.aggregateAnalytics) {
    throw new Error("sqlite sync source must implement aggregateAnalytics");
  }
  return await source.aggregateAnalytics(
    {},
    createSessionAttributionResolverCache()
  );
}
