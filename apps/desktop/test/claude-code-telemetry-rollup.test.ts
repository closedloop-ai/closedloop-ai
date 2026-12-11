import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeTelemetrySyncLocalError } from "../src/main/agent-sync/claude-code-telemetry-sync-service.js";
import { createClaudeCodeTelemetrySyncStore } from "../src/main/database/claude-code-telemetry-sync-store.js";
import { CLAUDE_CODE_TELEMETRY_SESSION_ABSENT_ERROR } from "../src/main/otel/claude-code-telemetry-candidates.js";
import {
  openTestDatabase,
  SESSION_ID,
  seedSession,
} from "./helpers/claude-code-otel-fixtures.js";

const OTHER_SESSION_ID = "claude-otel-second-session";
const SOURCE_KEY = "claude_code_telemetry:target-1";
const COST_AT = "2026-06-18T19:00:00.000Z";
const ERROR_AT = "2026-06-18T19:05:00.000Z";

type Db = Awaited<ReturnType<typeof openTestDatabase>>["db"];

async function seedSecondSession(db: Db): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
     VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
    OTHER_SESSION_ID,
    "2026-06-18T18:00:00.000Z"
  );
}

async function seedCostEvent(db: Db, sessionId: string): Promise<void> {
  await db.run(
    `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key,
        attribution_source, skill_name, data_revision)
     VALUES ($1, $2, 'claude-sonnet-4-5', 1.25, $3, 'skill:frankenstein',
             'otel', 'frankenstein', 1)`,
    `cost-${sessionId}`,
    sessionId,
    COST_AT
  );
}

async function seedErrorEvent(db: Db, sessionId: string): Promise<void> {
  await db.run(
    `INSERT INTO claude_code_error_event
       (id, session_id, error_kind, observed_at, occurrence_key, data_revision)
     VALUES ($1, $2, 'api_error', $3, '', 1)`,
    `err-${sessionId}`,
    sessionId,
    ERROR_AT
  );
}

test("ISS-10717: an unrecorded signal family is omitted, a measured zero is sent", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedSecondSession(db);
    await seedCostEvent(db, SESSION_ID);
    await seedErrorEvent(db, OTHER_SESSION_ID);

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const pending = await store.loadPendingSessions(SOURCE_KEY, 10);
    const bySession = new Map(
      pending.map((entry) => [entry.sessionId, entry.session])
    );

    assert.equal(pending.length, 2);
    assert.equal(bySession.get(SESSION_ID)?.costEventCount, 1);
    assert.equal(bySession.get(OTHER_SESSION_ID)?.costEventCount, 0);
    for (const session of bySession.values()) {
      assert.equal(session.llmRequestCount, undefined);
    }
  } finally {
    await cleanup();
  }
});

test("ISS-10717: component attribution survives the rollup", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedCostEvent(db, SESSION_ID);

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.deepEqual(pending?.session.components, [
      {
        attributionKey: "skill:frankenstein",
        attributionSource: "otel",
        agentName: undefined,
        skillName: "frankenstein",
        pluginName: undefined,
        mcpServerName: undefined,
        mcpToolName: undefined,
        querySource: undefined,
        speed: undefined,
        effort: undefined,
        costEventCount: 1,
        costUsd: "1.25",
        marketplaceName: undefined,
      },
    ]);
  } finally {
    await cleanup();
  }
});

test("ISS-10717: a delivered session leaves the owed set until its corpus moves", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await seedCostEvent(db, SESSION_ID);
    const store = createClaudeCodeTelemetrySyncStore(db.prisma);

    const [first] = await store.loadPendingSessions(SOURCE_KEY, 10);
    assert.ok(first);
    await store.recordDelivered(
      SOURCE_KEY,
      SESSION_ID,
      first.observedTo,
      first.attributionDigest
    );

    assert.deepEqual(await store.loadPendingSessions(SOURCE_KEY, 10), []);

    await seedErrorEvent(db, SESSION_ID);
    const owed = await store.loadPendingSessions(SOURCE_KEY, 10);
    assert.equal(owed.length, 1);
    assert.equal(owed[0]?.observedTo, ERROR_AT);
  } finally {
    await cleanup();
  }
});

test("ISS-10717: a session with no Claude Code rows is never shipped", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const store = createClaudeCodeTelemetrySyncStore(db.prisma);

    assert.deepEqual(await store.loadPendingSessions(SOURCE_KEY, 10), []);
  } finally {
    await cleanup();
  }
});

test("ISS-10717: the candidate query's recovery arm reads the value the lane writes", () => {
  assert.equal(
    CLAUDE_CODE_TELEMETRY_SESSION_ABSENT_ERROR,
    ClaudeCodeTelemetrySyncLocalError.SessionAbsent
  );
});
