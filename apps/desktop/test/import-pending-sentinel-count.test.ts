import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import {
  BASELINE_MIGRATIONS,
  LEGACY_SCHEMA_REASSERT_SEQUENCE,
} from "../src/main/database/migration/baseline-schema.js";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { runDesktopMigrations } from "../src/main/database/migration/migration-runner.js";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const NOW = "2026-07-10T12:00:00.000Z";
const LONG_AGO = "2026-01-01T00:00:00.000Z";

type SeedRow = {
  id: string;
  dataRevision: number;
  updatedAt: string | null;
};

const SEED_ROWS: SeedRow[] = [
  {
    id: "pending-a",
    dataRevision: DATA_REVISION_IMPORT_PENDING,
    updatedAt: NOW,
  },
  {
    id: "pending-b",
    dataRevision: DATA_REVISION_IMPORT_PENDING,
    updatedAt: LONG_AGO,
  },
  {
    id: "pending-c",
    dataRevision: DATA_REVISION_IMPORT_PENDING,
    updatedAt: null,
  },
  { id: "sealed", dataRevision: effectiveDataRevision(), updatedAt: LONG_AGO },
];

async function openSeededDatabase(dataDir: string) {
  const { db } = await openMigrationDatabase(dataDir);
  await runDesktopMigrations(db, {
    migrations: MIGRATIONS,
    baselineStatements: LEGACY_SCHEMA_REASSERT_SEQUENCE,
    baselineMigrations: BASELINE_MIGRATIONS,
  });
  for (const row of SEED_ROWS) {
    await db.query(
      "INSERT INTO sessions (id, data_revision, updated_at) VALUES ($1, $2, $3)",
      [row.id, row.dataRevision, row.updatedAt]
    );
  }
  await db.close();

  return openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    emit: () => {},
    now: () => NOW,
  });
}

test("listImportPendingSessionIds returns every sentinel row regardless of updated_at", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-pending-ids-"));
  const agentDatabase = await openSeededDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  try {
    assert.deepEqual(await agentDatabase.listImportPendingSessionIds(100), [
      "pending-a",
      "pending-b",
      "pending-c",
    ]);
  } finally {
    await agentDatabase.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("listImportPendingSessionIds caps the snapshot stably so two ticks compare like for like", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-pending-cap-"));
  const agentDatabase = await openSeededDatabase(
    path.join(dir, "agent-dashboard.sqlite")
  );
  try {
    const first = await agentDatabase.listImportPendingSessionIds(2);
    const second = await agentDatabase.listImportPendingSessionIds(2);
    assert.deepEqual(first, ["pending-a", "pending-b"]);
    assert.deepEqual(second, first);
    assert.equal(
      (await agentDatabase.listImportPendingSessionIds(0)).length,
      1
    );
  } finally {
    await agentDatabase.close();
    await rm(dir, { recursive: true, force: true });
  }
});
