import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  getSharedAgentSessions,
  getSharedAgentSessionUsage,
} from "../src/main/session/shared-agent-sessions-api.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function insertSession(
  db: SqliteDb,
  id: string,
  primaryModel: string | null
): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, status, started_at, updated_at, ended_at, harness, billing_mode, model)
     VALUES ($1, 'completed', $2, $2, NULL, 'claude', 'api', $3)`,
    id,
    "2026-03-10T10:00:00.000Z",
    primaryModel
  );
}

async function insertToken(
  db: SqliteDb,
  sessionId: string,
  model: string
): Promise<void> {
  await db.run(
    `INSERT INTO token_usage (
       session_id, model, input_tokens, output_tokens,
       cache_read_tokens, cache_write_tokens, raw_input, raw_output,
       raw_cache_read, raw_cache_write, created_at, updated_at
     )
     VALUES ($1, $2, 100, 50, 0, 0, 100, 50, 0, 0, $3, $3)`,
    sessionId,
    model,
    "2026-03-10T10:05:00.000Z"
  );
}

async function seedDivergentCorpus(db: SqliteDb): Promise<void> {
  await insertSession(db, "s-a", "claude-opus");
  await insertSession(db, "s-b", "claude-sonnet");
  await insertSession(db, "s-c", null);
  await insertToken(db, "s-a", "claude-opus");
  await insertToken(db, "s-a", "claude-haiku");
  await insertToken(db, "s-b", "claude-sonnet");
  await insertToken(db, "s-c", "claude-opus");
}

function withoutAggregate(
  source: AgentSessionSyncSource
): AgentSessionSyncSource {
  return { ...source, aggregateUsage: undefined };
}

test("Model facet options come from the primary model, distinct from byModel — both usage paths (FEA-4303)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await seedDivergentCorpus(db);
    const source = db.syncSource as AgentSessionSyncSource;

    for (const [label, resolved] of [
      ["aggregate", source],
      ["hydrate", withoutAggregate(source)],
    ] as const) {
      const usage = await getSharedAgentSessionUsage(resolved, {});

      const facetModels = (usage.modelFilterOptions ?? [])
        .map((option) => option.model)
        .sort();
      assert.deepEqual(
        facetModels,
        ["claude-opus", "claude-sonnet"],
        `${label}: facet options are the two PRIMARY models, null dropped`
      );

      assert.ok(usage.byModel, `${label}: byModel is produced on this path`);
      const byModelModels = usage.byModel.map((row) => row.model).sort();
      assert.ok(
        byModelModels.includes("claude-haiku"),
        `${label}: byModel carries the subagent-only model`
      );
      assert.ok(
        !facetModels.includes("claude-haiku"),
        `${label}: subagent model must not be a selectable Model option`
      );
    }
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("List predicate filters on the primary model, not per-token-usage models (FEA-4303)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agent-dashboard-sqlite-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await seedDivergentCorpus(db);
    const source = db.syncSource as AgentSessionSyncSource;

    const haiku = await getSharedAgentSessions(source, {
      models: ["claude-haiku"],
    });
    assert.equal(
      haiku.total,
      0,
      "claude-haiku is only a subagent model → no primary-model match"
    );

    const opus = await getSharedAgentSessions(source, {
      models: ["claude-opus"],
    });
    assert.deepEqual(
      opus.items.map((item) => item.id).sort(),
      ["s-a"],
      "claude-opus matches only the session whose PRIMARY model is claude-opus"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
