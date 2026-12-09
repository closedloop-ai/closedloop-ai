import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compareMigrationDirNames } from "../../scripts/migration-order.mjs";
import { openMigrationDatabase } from "../../src/main/database/migration/migration-executor.js";

const MIGRATIONS_DIR = path.join(
  import.meta.dirname,
  "..",
  "..",
  "prisma",
  "migrations"
);
/** Any non-zero revision; the migrations reset only the capped sessions. */
export const SEEDED_REVISION = 113;
const SEED_TIMESTAMP = "2026-11-01T12:00:00.000Z";

export type SqliteDb = Awaited<ReturnType<typeof openMigrationDatabase>>["db"];

/** A store migrated up to, but not including, `migrationDir`. */
export function createOperationClaimsMigrationFixture(migrationDir: string): {
  openPredecessorDatabase: () => Promise<SqliteDb>;
  migrationSql: () => string;
  cleanup: () => Promise<void>;
} {
  const tempDirs: string[] = [];
  return {
    openPredecessorDatabase: async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "claims-migration-"));
      tempDirs.push(dir);
      const { db } = await openMigrationDatabase(
        path.join(dir, "agent-dashboard.sqlite")
      );
      const predecessors = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            compareMigrationDirNames(entry.name, migrationDir) < 0
        )
        .map((entry) => entry.name)
        .sort(compareMigrationDirNames)
        .map((dirName) =>
          readFileSync(
            path.join(MIGRATIONS_DIR, dirName, "migration.sql"),
            "utf8"
          )
        )
        .join("\n");
      await db.exec(predecessors);
      return db;
    },
    migrationSql: () =>
      readFileSync(
        path.join(MIGRATIONS_DIR, migrationDir, "migration.sql"),
        "utf8"
      ),
    cleanup: async () => {
      await Promise.all(
        tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
      );
    },
  };
}

/** One session per key with that stored coverage, plus `no-claims` with none. */
export async function seedOperationClaimsCoverage(
  db: SqliteDb,
  coverageBySession: Record<string, string>
): Promise<void> {
  for (const id of [...Object.keys(coverageBySession), "no-claims"]) {
    await db.query(
      `INSERT INTO sessions (id, status, last_activity_at, data_revision)
       VALUES ($1, 'inactive', $2, $3)`,
      [id, SEED_TIMESTAMP, SEEDED_REVISION]
    );
  }
  for (const [id, coverage] of Object.entries(coverageBySession)) {
    await db.query(
      `INSERT INTO session_operation_claims
         (session_id, extractor_version, digest, coverage, claims, updated_at)
       VALUES ($1, 4, $2, $3, '[]', $4)`,
      [id, "d".repeat(64), coverage, SEED_TIMESTAMP]
    );
  }
}

export async function sessionRevisions(
  db: SqliteDb
): Promise<{ id: string; data_revision: number }[]> {
  const result = await db.query<{ id: string; data_revision: number }>(
    "SELECT id, data_revision FROM sessions ORDER BY id"
  );
  return result.rows.map((row) => ({
    id: row.id,
    data_revision: Number(row.data_revision),
  }));
}
