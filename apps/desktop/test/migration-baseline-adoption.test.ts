import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import {
  BASELINE_MIGRATIONS,
  LEGACY_SCHEMA_REASSERT_SEQUENCE,
} from "../src/main/database/migration/baseline-schema.js";
import {
  openMigrationDatabase,
  type SqliteClient,
} from "../src/main/database/migration/migration-executor.js";
import { runDesktopMigrations } from "../src/main/database/migration/migration-runner.js";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";

const tempDirs: string[] = [];

const NO_SUCH_COLUMN_RE = /no such column/i;

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function openDb(): Promise<SqliteClient> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "baseline-adopt-"));
  tempDirs.push(dir);
  const { db } = await openMigrationDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  return db;
}

function runRealMigrations(db: SqliteClient) {
  return runDesktopMigrations(db, {
    migrations: MIGRATIONS,
    baselineStatements: LEGACY_SCHEMA_REASSERT_SEQUENCE,
    baselineMigrations: BASELINE_MIGRATIONS,
  });
}

async function tableExists(db: SqliteClient, name: string): Promise<boolean> {
  const r = await db.query<{ present: number }>(
    `SELECT EXISTS (
       SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = $1
     ) AS present`,
    [name]
  );
  return r.rows[0]?.present === 1;
}

async function columnExists(
  db: SqliteClient,
  table: string,
  column: string
): Promise<boolean> {
  const r = await db.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM pragma_table_info('${table}') WHERE name = $1`,
    [column]
  );
  return Number(r.rows[0]?.n) > 0;
}

test("a clean install applies 0001_init once and is a no-op thereafter", async () => {
  const db = await openDb();
  try {
    const first = await runRealMigrations(db);
    assert.deepEqual(
      first.applied,
      MIGRATIONS.map((m) => m.name)
    );
    assert.ok(await tableExists(db, "sessions"));
    assert.ok(await tableExists(db, "token_events"));

    const second = await runRealMigrations(db);
    assert.deepEqual(second.applied, []);
    assert.deepEqual(second.baselined, []);
  } finally {
    await db.close();
  }
});

test("an untracked PARTIAL store heals: missing tables are created, present ones survive", async () => {
  const db = await openDb();
  try {
    await runRealMigrations(db);
    await db.query(
      `INSERT INTO sessions (id, status, harness)
       VALUES ('keep-me', 'completed', 'claude')`
    );
    assert.equal(
      await tableExists(db, "repository_default_authorities"),
      false
    );
    assert.equal(await tableExists(db, "cloud_github_branch_overlays"), false);

    await db.exec('DROP TABLE "token_events";');
    await db.exec('DELETE FROM "_desktop_migrations";');
    assert.equal(await tableExists(db, "token_events"), false);
    assert.ok(await tableExists(db, "sessions"));

    const outcome = await runRealMigrations(db);
    assert.deepEqual(
      outcome.applied,
      MIGRATIONS.map((m) => m.name)
    );
    assert.ok(await tableExists(db, "token_events"));

    const kept = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sessions WHERE id = 'keep-me'"
    );
    assert.equal(Number(kept.rows[0]?.n), 1);
  } finally {
    await db.close();
  }
});

test("multi-ADD-COLUMN heal re-applies a MISSING column even when an earlier ADD is a duplicate", async () => {
  const db = await openDb();
  try {
    await runRealMigrations(db);
    assert.ok(await columnExists(db, "artifacts", "committed_at"));
    assert.ok(await columnExists(db, "pull_requests", "opened_at"));

    await db.exec('ALTER TABLE "pull_requests" DROP COLUMN "opened_at";');
    await db.exec('DELETE FROM "_desktop_migrations";');
    assert.ok(await columnExists(db, "artifacts", "committed_at"));
    assert.equal(await columnExists(db, "pull_requests", "opened_at"), false);

    const outcome = await runRealMigrations(db);
    assert.deepEqual(
      outcome.applied,
      MIGRATIONS.map((m) => m.name)
    );
    assert.ok(await columnExists(db, "pull_requests", "opened_at"));
    assert.ok(await columnExists(db, "artifacts", "committed_at"));
  } finally {
    await db.close();
  }
});

test("re-applying a DROP COLUMN migration on an untracked store heals instead of throwing", async () => {
  const db = await openDb();
  try {
    await runRealMigrations(db);
    assert.equal(await columnExists(db, "plans", "sync_state"), false);

    await db.exec('DELETE FROM "_desktop_migrations";');

    const outcome = await runRealMigrations(db);
    assert.deepEqual(
      outcome.applied,
      MIGRATIONS.map((m) => m.name)
    );
    assert.equal(await columnExists(db, "plans", "sync_state"), false);
    assert.ok(await columnExists(db, "plans", "plan_key"));
  } finally {
    await db.close();
  }
});

test("an EARLIER migration referencing a LATER-dropped column heals on an untracked store", async () => {
  const db = await openDb();
  try {
    await runRealMigrations(db);
    assert.equal(
      await columnExists(db, "artifacts", "enrichment_state"),
      false
    );

    await db.exec('DELETE FROM "_desktop_migrations";');

    const outcome = await runRealMigrations(db);
    assert.deepEqual(
      outcome.applied,
      MIGRATIONS.map((m) => m.name)
    );
    assert.equal(
      await columnExists(db, "artifacts", "enrichment_state"),
      false
    );
    assert.ok(await columnExists(db, "artifacts", "title"));
    assert.ok(await columnExists(db, "artifacts", "branch_name"));
  } finally {
    await db.close();
  }
});

test("a `no such column` for a column NOTHING drops still fails the run", async () => {
  const db = await openDb();
  try {
    await runRealMigrations(db);
    await db.exec('DELETE FROM "_desktop_migrations";');

    await assert.rejects(
      () =>
        runDesktopMigrations(db, {
          migrations: [
            ...MIGRATIONS,
            {
              name: "9999_references_a_column_nothing_drops",
              sql: 'ALTER TABLE "artifacts" ADD COLUMN "kind" TEXT;\nCREATE INDEX "idx_probe" ON "artifacts"("column_that_never_existed");',
              checksum: "test-only-not-a-real-migration",
            },
          ],
          baselineStatements: LEGACY_SCHEMA_REASSERT_SEQUENCE,
          baselineMigrations: BASELINE_MIGRATIONS,
        }),
      NO_SUCH_COLUMN_RE
    );
  } finally {
    await db.close();
  }
});
