import assert from "node:assert/strict";
import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS,
  DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS,
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { test } from "vitest";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { createClaudeCodeTelemetrySyncStore } from "../src/main/database/claude-code-telemetry-sync-store.js";
import { CLAUDE_CODE_SIGNAL_SOURCES } from "../src/main/otel/claude-code-telemetry-candidates.js";
import {
  openTestDatabase,
  SESSION_ID,
  seedSession,
} from "./helpers/claude-code-otel-fixtures.js";

const SOURCE_KEY = "claude_code_telemetry:target-1";
const OLD_AT = "2026-06-18T19:00:00.000Z";
const NEWER_AT = "2026-06-18T19:10:00.000Z";

const LANE_INFRASTRUCTURE_TABLES = [
  "claude_code_signal_drop",
  "claude_code_telemetry_sync_cursor",
  "claude_code_telemetry_attribution_input",
];

type Db = Awaited<ReturnType<typeof openTestDatabase>>["db"];

async function seedOtherSession(db: Db, id: string): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
     VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
    id,
    "2026-06-18T18:00:00.000Z"
  );
}

async function claudeCodeTablesInDatabase(db: Db): Promise<string[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ name: string }[]>(
    `SELECT name FROM sqlite_master
      WHERE type = 'table' AND name LIKE 'claude_code_%'
      ORDER BY name ASC`
  );
  return rows.map((row) => row.name);
}

test("ISS-11322: every claude_code_* signal table is a candidate-union operand", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    const declared = await claudeCodeTablesInDatabase(db);
    const expected = declared
      .filter((name) => !LANE_INFRASTRUCTURE_TABLES.includes(name))
      .sort();
    const operands = CLAUDE_CODE_SIGNAL_SOURCES.map(([table]) => table).sort();

    assert.equal(expected.length, 14);
    assert.deepEqual(operands, expected);
    for (const table of LANE_INFRASTRUCTURE_TABLES) {
      assert.ok(!operands.includes(table), `${table} must not be an operand`);
    }
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a session whose ONLY rows are in a previously-omitted table is selected", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_auth_event
         (id, session_id, observed_at, action, occurrence_key, data_revision)
       VALUES ('auth-1', $1, $2, 'login', '', 1)`,
      SESSION_ID,
      OLD_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const pending = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.sessionId, SESSION_ID);
    assert.equal(pending[0]?.session.authEventCount, 1);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a write into a previously-omitted table invalidates an existing cursor", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_cost_event
         (id, session_id, model, cost_usd, observed_at, attribution_key,
          attribution_source, data_revision)
       VALUES ('cost-1', $1, 'claude-sonnet-4-5', 1.25, $2, '', 'otel', 1)`,
      SESSION_ID,
      OLD_AT
    );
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

    await db.run(
      `INSERT INTO claude_code_plugin_event
         (id, session_id, lifecycle, observed_at, plugin_key, data_revision)
       VALUES ('plugin-1', $1, 'installed', $2, 'k', 1)`,
      SESSION_ID,
      NEWER_AT
    );

    const owed = await store.loadPendingSessions(SOURCE_KEY, 10);
    assert.equal(owed.length, 1);
    assert.equal(owed[0]?.observedTo, NEWER_AT);
    assert.equal(owed[0]?.session.pluginEventCount, 1);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: active_time reaches the wire as summed SECONDS per activity type, never a row count", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_active_time
         (id, session_id, observed_at, activity_type, seconds, data_revision)
       VALUES ('at-1', $1, $2, 'user', 60, 1),
              ('at-2', $1, $3, 'user', 30, 1),
              ('at-3', $1, $2, 'cli', 5.5, 1)`,
      SESSION_ID,
      OLD_AT,
      NEWER_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    const byType = new Map(
      (pending?.session.activeTime ?? []).map((row) => [
        row.activityType,
        row.seconds,
      ])
    );
    assert.equal(byType.get("user"), "90");
    assert.equal(byType.get("cli"), "5.5");
    assert.equal(byType.size, 2);
    assert.ok(
      !Object.hasOwn(pending?.session ?? {}, "activeTimeCount"),
      "active_time must never be carried as a row count"
    );
    assert.equal(pending?.session.activeTimeTruncated, undefined);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: session_start reaches the wire as SUMMED session_count, never a row count", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_session_start
         (id, session_id, observed_at, start_type, session_count, data_revision)
       VALUES ('ss-1', $1, $2, 'startup', 3, 1),
              ('ss-2', $1, $3, 'clear', 4, 1)`,
      SESSION_ID,
      OLD_AT,
      NEWER_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.equal(pending?.session.sessionStartCount, 7);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: lines_of_code reaches the wire per (model, change type), never one blended sum", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_lines_of_code
         (id, session_id, model, observed_at, change_type, line_count, data_revision)
       VALUES ('loc-1', $1, 'claude-sonnet-4-5', $2, 'added', 100, 1),
              ('loc-2', $1, 'claude-sonnet-4-5', $3, 'removed', 25, 1),
              ('loc-3', $1, 'claude-opus-4-1', $2, 'added', 5, 1)`,
      SESSION_ID,
      OLD_AT,
      NEWER_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    const byKey = new Map(
      (pending?.session.linesOfCode ?? []).map((row) => [
        `${row.model}/${row.changeType}`,
        row.lineCount,
      ])
    );
    assert.equal(byKey.get("claude-sonnet-4-5/added"), "100");
    assert.equal(byKey.get("claude-sonnet-4-5/removed"), "25");
    assert.equal(byKey.get("claude-opus-4-1/added"), "5");
    assert.equal(byKey.size, 3);
    assert.ok(
      !Object.hasOwn(pending?.session ?? {}, "linesOfCodeCount"),
      "lines_of_code must never be carried as a row count"
    );
  } finally {
    await cleanup();
  }
});

test("ISS-11322: session_identity reaches the wire as DIMENSIONS, never a count of 1", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_session_identity
         (session_id, observed_at, organization_id, user_account_uuid,
          identity_source, terminal_type, app_version, app_entrypoint,
          data_revision)
       VALUES ($1, $2, 'org-7', 'user-uuid-should-not-travel', 'otel',
               'iTerm.app', '2.1.3', 'cli', 1)`,
      SESSION_ID,
      OLD_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.deepEqual(pending?.session.identity, {
      organizationId: "org-7",
      identitySource: "otel",
      terminalType: "iTerm.app",
      appVersion: "2.1.3",
      appEntrypoint: "cli",
    });
    assert.ok(
      !JSON.stringify(pending?.session).includes("user-uuid-should-not-travel"),
      "the user account identifier must not cross this boundary"
    );
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a never-recorded value-bearing family is OMITTED, a recorded-but-empty one is an empty array", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const other = "claude-otel-second-session";
    await seedOtherSession(db, other);
    await db.run(
      `INSERT INTO claude_code_active_time
         (id, session_id, observed_at, activity_type, seconds, data_revision)
       VALUES ('at-1', $1, $2, 'user', 12, 1)`,
      SESSION_ID,
      OLD_AT
    );
    await db.run(
      `INSERT INTO claude_code_auth_event
         (id, session_id, observed_at, action, occurrence_key, data_revision)
       VALUES ('auth-2', $1, $2, 'login', '', 1)`,
      other,
      OLD_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const bySession = new Map(
      (await store.loadPendingSessions(SOURCE_KEY, 10)).map((entry) => [
        entry.sessionId,
        entry.session,
      ])
    );

    assert.deepEqual(bySession.get(other)?.activeTime, []);
    assert.equal(bySession.get(other)?.linesOfCode, undefined);
    assert.equal(bySession.get(SESSION_ID)?.linesOfCode, undefined);
    assert.equal(bySession.get(other)?.identity, undefined);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a cursor stamped with the previous effectiveDataRevision() reads as absent", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_active_time
         (id, session_id, observed_at, activity_type, seconds, data_revision)
       VALUES ('at-1', $1, $2, 'user', 12, 1)`,
      SESSION_ID,
      OLD_AT
    );
    await db.run(
      `INSERT INTO claude_code_telemetry_sync_cursor
         (source_key, session_id, synced_observed_to, rejected_attempts,
          deferred_attempts, data_revision, updated_at,
          delivered_protocol_version)
       VALUES ($1, $2, $3, 0, 0, $4, $3, $5)`,
      SOURCE_KEY,
      SESSION_ID,
      OLD_AT,
      effectiveDataRevision() - 1,
      DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const owed = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.equal(owed.length, 1, "a stale-revision cursor must read as absent");
    assert.equal(owed[0]?.observedTo, OLD_AT);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: an active-time breakdown over the cap is flagged truncated, not returned as whole", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const over = DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS + 1;
    for (let i = 0; i < over; i += 1) {
      await db.run(
        `INSERT INTO claude_code_active_time
           (id, session_id, observed_at, activity_type, seconds, data_revision)
         VALUES ($1, $2, $3, $4, $5, 1)`,
        `at-${i}`,
        SESSION_ID,
        OLD_AT,
        `activity-${i}`,
        i + 1
      );
    }

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.equal(pending?.session.activeTimeTruncated, true);
    assert.equal(
      pending?.session.activeTime?.length,
      DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS
    );
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a lines-of-code breakdown over the cap is flagged truncated", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const over = DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS + 1;
    for (let i = 0; i < over; i += 1) {
      await db.run(
        `INSERT INTO claude_code_lines_of_code
           (id, session_id, model, observed_at, change_type, line_count, data_revision)
         VALUES ($1, $2, $3, $4, 'added', $5, 1)`,
        `loc-${i}`,
        SESSION_ID,
        `model-${i}`,
        OLD_AT,
        i + 1
      );
    }

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.equal(pending?.session.linesOfCodeTruncated, true);
    assert.equal(
      pending?.session.linesOfCode?.length,
      DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS
    );
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a row dropped as unrepresentable is a disclosed shortfall, not a silent shrink", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await db.run(
      `INSERT INTO claude_code_active_time
         (id, session_id, observed_at, activity_type, seconds, data_revision)
       VALUES ('at-ok', $1, $2, 'user', 30, 1),
              ('at-huge', $1, $2, 'cli', 999999999999, 1)`,
      SESSION_ID,
      OLD_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);

    assert.deepEqual(pending?.session.activeTime, [
      { activityType: "user", seconds: "30" },
    ]);
    assert.equal(pending?.session.activeTimeTruncated, true);
  } finally {
    await cleanup();
  }
});

test("ISS-11322: a machine that never recorded identity omits the field rather than claiming the session has none", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const other = "claude-otel-identity-peer";
    await seedOtherSession(db, other);
    await db.run(
      `INSERT INTO claude_code_session_identity
         (session_id, observed_at, organization_id, data_revision)
       VALUES ($1, $2, 'org-9', 1)`,
      other,
      OLD_AT
    );
    await db.run(
      `INSERT INTO claude_code_auth_event
         (id, session_id, observed_at, action, occurrence_key, data_revision)
       VALUES ('auth-9', $1, $2, 'login', '', 1)`,
      SESSION_ID,
      OLD_AT
    );

    const store = createClaudeCodeTelemetrySyncStore(db.prisma);
    const bySession = new Map(
      (await store.loadPendingSessions(SOURCE_KEY, 10)).map((entry) => [
        entry.sessionId,
        entry.session,
      ])
    );

    assert.deepEqual(bySession.get(SESSION_ID)?.identity, {});
    assert.equal(bySession.get(other)?.identity?.organizationId, "org-9");
  } finally {
    await cleanup();
  }
});
