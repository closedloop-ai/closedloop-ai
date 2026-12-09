import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import { compareMigrationDirNames } from "../scripts/migration-order.mjs";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";

const MIGRATIONS_DIR = path.join(
  import.meta.dirname,
  "..",
  "prisma",
  "migrations"
);
const MIGRATION_DIR = "20261123193918_iss14626_operation_evidence_replay";
const SEED_TIMESTAMP = "2026-11-01T12:00:00.000Z";
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

test("adds a nullable replay-owner marker that an existing cursor reads as NULL", async () => {
  const db = await openPredecessorDatabase();
  try {
    await db.query(
      `INSERT INTO sync_state (source_key, observed_top_updated_at, updated_at)
       VALUES ($1, $2, $2)`,
      ["source-before", SEED_TIMESTAMP]
    );

    await db.exec(migrationSql());

    assert.deepEqual(await markers(db), [
      { source_key: "source-before", operation_evidence_replay_owner: null },
    ]);
    await db.query(
      `UPDATE sync_state SET operation_evidence_replay_owner = $1
       WHERE source_key = $2`,
      ["owner-a", "source-before"]
    );
    assert.deepEqual(await markers(db), [
      {
        source_key: "source-before",
        operation_evidence_replay_owner: "owner-a",
      },
    ]);
  } finally {
    await db.close();
  }
});

type SqliteDb = Awaited<ReturnType<typeof openMigrationDatabase>>["db"];

async function openPredecessorDatabase(): Promise<SqliteDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14626-migration-"));
  tempDirs.push(dir);
  const { db } = await openMigrationDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  const predecessors = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        compareMigrationDirNames(entry.name, MIGRATION_DIR) < 0
    )
    .map((entry) => entry.name)
    .sort(compareMigrationDirNames)
    .map((dirName) =>
      readFileSync(path.join(MIGRATIONS_DIR, dirName, "migration.sql"), "utf8")
    )
    .join("\n");
  await db.exec(predecessors);
  return db;
}

function migrationSql(): string {
  return readFileSync(
    path.join(MIGRATIONS_DIR, MIGRATION_DIR, "migration.sql"),
    "utf8"
  );
}

async function markers(
  db: SqliteDb
): Promise<
  { source_key: string; operation_evidence_replay_owner: string | null }[]
> {
  const result = await db.query<{
    source_key: string;
    operation_evidence_replay_owner: string | null;
  }>(
    "SELECT source_key, operation_evidence_replay_owner FROM sync_state ORDER BY source_key"
  );
  return result.rows.map((row) => ({
    source_key: row.source_key,
    operation_evidence_replay_owner: row.operation_evidence_replay_owner,
  }));
}
