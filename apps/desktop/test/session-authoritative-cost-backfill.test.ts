import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { runDesktopMigrations } from "../src/main/database/migration/migration-runner.js";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";

const MIGRATION_NAME = "0074_iss7229_session_authoritative_cost_usd";
const REQUEUE_MIGRATION_NAME = "0077_iss7229_authoritative_cost_resync_seen";
const THROUGH_REQUEUE = MIGRATIONS.slice(
  0,
  MIGRATIONS.findIndex((m) => m.name === REQUEUE_MIGRATION_NAME) + 1
);
const BEFORE = MIGRATIONS.slice(
  0,
  MIGRATIONS.findIndex((m) => m.name === MIGRATION_NAME)
);
const THROUGH = MIGRATIONS.slice(
  0,
  MIGRATIONS.findIndex((m) => m.name === MIGRATION_NAME) + 1
);

const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(
    dirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function freshDb() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7229-backfill-"));
  dirs.push(dir);
  const { db } = await openMigrationDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  return db;
}

test("0074 backfills sessions whose cost events predate the column", async () => {
  assert.ok(
    BEFORE.length > 0 && THROUGH.length === BEFORE.length + 1,
    `expected ${MIGRATION_NAME} in the shipped manifest`
  );

  const db = await freshDb();
  await runDesktopMigrations(db, {
    migrations: BEFORE,
    baselineStatements: [],
    baselineMigrations: [],
    legacySentinelTable: "sessions",
  });

  const beforeColumns = await db.query<{ name: string }>(
    "SELECT name FROM pragma_table_info($1) WHERE name = $2",
    ["sessions", "authoritative_cost_usd"]
  );
  assert.equal(beforeColumns.rows.length, 0);

  for (const [id, name] of [
    ["captured-session", "captured"],
    ["quiet-session", "quiet"],
  ]) {
    await db.query(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, last_activity_at, harness)
       VALUES ($1, $2, 'inactive', $3, $3, $3, 'claude_code')`,
      [id, name, "2026-08-01T00:00:00.000Z"]
    );
  }
  for (const [suffix, cost] of [
    ["a", "1.25"],
    ["b", "2.50"],
  ]) {
    await db.query(
      `INSERT INTO claude_code_cost_event
         (id, session_id, model, cost_usd, observed_at, attribution_key)
       VALUES ($1, 'captured-session', 'claude-opus-4-8', $2, $3, '')`,
      [
        `evt-${suffix}`,
        cost,
        `2026-08-01T00:0${suffix === "a" ? 1 : 2}:00.000Z`,
      ]
    );
  }

  const outcome = await runDesktopMigrations(db, {
    migrations: THROUGH,
    baselineStatements: [],
    baselineMigrations: [],
    legacySentinelTable: "sessions",
  });
  assert.deepEqual(outcome.applied, [MIGRATION_NAME]);

  const rows = await db.query<{
    id: string;
    authoritative_cost_usd: number | null;
  }>("SELECT id, authoritative_cost_usd FROM sessions ORDER BY id", []);
  assert.deepEqual(
    rows.rows.map((r) => [
      r.id,
      r.authoritative_cost_usd === null
        ? null
        : Number(r.authoritative_cost_usd),
    ]),
    [
      ["captured-session", 3.75],
      ["quiet-session", null],
    ]
  );
});

test("the resync step adds the marker table and moves no session cursor", async () => {
  assert.ok(
    MIGRATIONS.some((m) => m.name === REQUEUE_MIGRATION_NAME),
    `${REQUEUE_MIGRATION_NAME} is not in the manifest — renamed or renumbered?`
  );
  assert.ok(
    THROUGH_REQUEUE.length > THROUGH.length,
    `expected ${REQUEUE_MIGRATION_NAME} to come after ${MIGRATION_NAME}`
  );

  const db = await freshDb();
  await runDesktopMigrations(db, {
    migrations: BEFORE,
    baselineStatements: [],
    baselineMigrations: [],
    legacySentinelTable: "sessions",
  });

  const SEEDED_AT = "2026-08-01T00:00:00.000Z";
  for (const [id, name] of [
    ["captured-session", "captured"],
    ["quiet-session", "quiet"],
  ]) {
    await db.query(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, last_activity_at, harness)
       VALUES ($1, $2, 'inactive', $3, $3, $3, 'claude_code')`,
      [id, name, SEEDED_AT]
    );
  }
  await db.query(
    `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key)
     VALUES ('evt-requeue', 'captured-session', 'claude-opus-4-8', '3.75', $1, '')`,
    [SEEDED_AT]
  );

  await runDesktopMigrations(db, {
    migrations: THROUGH_REQUEUE,
    baselineStatements: [],
    baselineMigrations: [],
    legacySentinelTable: "sessions",
  });

  const markers = await db.query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM authoritative_cost_resync_seen",
    []
  );
  assert.equal(Number(markers.rows[0]?.n), 0);

  const rows = await db.query<{ id: string; updated_at: string }>(
    "SELECT id, updated_at FROM sessions ORDER BY id",
    []
  );
  const byId = new Map(rows.rows.map((r) => [r.id, r.updated_at]));

  assert.equal(byId.get("captured-session"), SEEDED_AT);
  assert.equal(byId.get("quiet-session"), SEEDED_AT);
});
