import assert from "node:assert/strict";
import { DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { test } from "vitest";
import { ClaudeCodeTelemetrySyncLocalError } from "../src/main/agent-sync/claude-code-telemetry-sync-service.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { createClaudeCodeTelemetrySyncStore } from "../src/main/database/claude-code-telemetry-sync-store.js";
import { CLAUDE_CODE_TELEMETRY_REWALK_PROTOCOL_FLOOR } from "../src/main/otel/claude-code-telemetry-candidates.js";
import {
  openTestDatabase,
  SESSION_ID,
  seedSession,
} from "./helpers/claude-code-otel-fixtures.js";

const SOURCE_KEY = "claude_code_telemetry:target-1";
const AT = "2026-06-18T19:00:00.000Z";
const OTHER_SESSION_ID = "claude-otel-other";

type Db = Awaited<ReturnType<typeof openTestDatabase>>["db"];

async function seedCostEvent(
  db: Db,
  id: string,
  sessionId: string
): Promise<void> {
  await db.run(
    `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key,
        attribution_source, data_revision)
     VALUES ($1, $2, 'claude-sonnet-4-5', 1.25, $3, '', 'otel', 1)`,
    id,
    sessionId,
    AT
  );
}

async function seedPreUpgradeCursor(
  db: Db,
  sessionId: string,
  options: { lastError?: string; updatedAt?: string } = {}
): Promise<void> {
  await db.run(
    `INSERT INTO claude_code_telemetry_sync_cursor
       (source_key, session_id, synced_observed_to, rejected_attempts,
        deferred_attempts, data_revision, last_error, updated_at)
     VALUES ($1, $2, $3, 0, 0, $4, $5, $6)`,
    SOURCE_KEY,
    sessionId,
    AT,
    effectiveDataRevision(),
    options.lastError ?? null,
    options.updatedAt ?? AT
  );
}

async function deliver(db: Db, sessionId: string): Promise<void> {
  const store = createClaudeCodeTelemetrySyncStore(db.prisma);
  const pending = await store.loadPendingSessions(SOURCE_KEY, 10);
  const entry = pending.find((candidate) => candidate.sessionId === sessionId);
  if (!entry) {
    throw new Error(`${sessionId} must be owed before it is delivered`);
  }
  await store.recordDelivered(
    SOURCE_KEY,
    sessionId,
    AT,
    entry.attributionDigest
  );
}

async function owedIds(db: Db, limit = 10): Promise<string[]> {
  const store = createClaudeCodeTelemetrySyncStore(db.prisma);
  const pending = await store.loadPendingSessions(SOURCE_KEY, limit);
  return pending.map((entry) => entry.sessionId);
}

test("the re-walk floor never exceeds the protocol this build delivers", () => {
  assert.ok(
    CLAUDE_CODE_TELEMETRY_REWALK_PROTOCOL_FLOOR <=
      DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION
  );
});

test("a session delivered before protocol 3 is owed exactly once after upgrade", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedCostEvent(db, "cost-1", SESSION_ID);
    await seedPreUpgradeCursor(db, SESSION_ID);

    assert.deepEqual(await owedIds(db), [SESSION_ID]);

    await deliver(db, SESSION_ID);

    assert.deepEqual(await owedIds(db), []);
    assert.deepEqual(await owedIds(db), []);
  } finally {
    await cleanup();
  }
});

test("a session the lane passed before the upgrade is not re-owed", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedCostEvent(db, "cost-1", SESSION_ID);
    await seedPreUpgradeCursor(db, SESSION_ID, {
      lastError: ClaudeCodeTelemetrySyncLocalError.PayloadRejected,
    });

    assert.deepEqual(await owedIds(db), []);
  } finally {
    await cleanup();
  }
});

test("a session_absent pass from before the upgrade keeps its cooldown", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedCostEvent(db, "cost-1", SESSION_ID);
    await seedPreUpgradeCursor(db, SESSION_ID, {
      lastError: ClaudeCodeTelemetrySyncLocalError.SessionAbsent,
      updatedAt: new Date().toISOString(),
    });

    assert.deepEqual(await owedIds(db), []);
  } finally {
    await cleanup();
  }
});

test("a fresh install delivers once and owes nothing extra", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedCostEvent(db, "cost-1", SESSION_ID);

    assert.deepEqual(await owedIds(db), [SESSION_ID]);
    await deliver(db, SESSION_ID);

    assert.deepEqual(await owedIds(db), []);
  } finally {
    await cleanup();
  }
});

test("re-owed sessions page through the lane's per-pass limit", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
       VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
      OTHER_SESSION_ID,
      AT
    );
    await seedCostEvent(db, "cost-1", SESSION_ID);
    await seedCostEvent(db, "cost-2", OTHER_SESSION_ID);
    await seedPreUpgradeCursor(db, SESSION_ID);
    await seedPreUpgradeCursor(db, OTHER_SESSION_ID);

    const firstPage = await owedIds(db, 1);
    assert.equal(firstPage.length, 1);

    await deliver(db, firstPage[0] ?? "");
    const secondPage = await owedIds(db, 1);
    assert.equal(secondPage.length, 1);
    assert.notEqual(secondPage[0], firstPage[0]);
  } finally {
    await cleanup();
  }
});
