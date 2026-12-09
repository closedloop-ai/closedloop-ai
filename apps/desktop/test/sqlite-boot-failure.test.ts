import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  DesktopMigrationError,
  MigrationRefusalKind,
} from "../src/main/lifecycle/migration-refusal.js";

const BOGUS_CHECKSUM = "0".repeat(64);

function bootOptions(dataDir: string) {
  return {
    dataDir,
    detectBillingMode: () => "unknown",
    log: () => {},
  };
}

async function seedTracking(
  dataDir: string,
  rows: { name: string; checksum: string }[]
): Promise<void> {
  const { db } = await openMigrationDatabase(dataDir);
  try {
    await db.exec(
      `CREATE TABLE IF NOT EXISTS "_desktop_migrations" (
         "name" TEXT PRIMARY KEY, "checksum" TEXT NOT NULL, "applied_at" TEXT NOT NULL
       )`
    );
    for (const row of rows) {
      await db.query(
        'INSERT INTO "_desktop_migrations" ("name", "checksum", "applied_at") VALUES ($1, $2, $3)',
        [row.name, row.checksum, "2026-01-01T00:00:00.000Z"]
      );
    }
  } finally {
    await db.close();
  }
}

async function withTempStore(
  run: (dataDir: string) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sqlite-boot-failure-"));
  try {
    await run(path.join(dir, "agent-dashboard.sqlite"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("ISS-5400: a checksum-drift refusal escapes openSqliteAgentDatabase unmasked", async () => {
  await withTempStore(async (dataDir) => {
    const first = MIGRATIONS[0];
    assert.ok(first, "migration manifest is empty");
    await seedTracking(dataDir, [
      { name: first.name, checksum: BOGUS_CHECKSUM },
    ]);

    await assert.rejects(
      openSqliteAgentDatabase(bootOptions(dataDir)),
      (error: unknown) =>
        error instanceof DesktopMigrationError &&
        error.kind === MigrationRefusalKind.ChecksumDrift,
      "boot must surface the runner's ChecksumDrift refusal, not a close() error or a wrapper"
    );
  });
});

test("ISS-5400: a downgrade refusal escapes openSqliteAgentDatabase unmasked", async () => {
  await withTempStore(async (dataDir) => {
    await seedTracking(dataDir, [
      { name: "0099_from_the_future", checksum: "a".repeat(64) },
    ]);

    await assert.rejects(
      openSqliteAgentDatabase(bootOptions(dataDir)),
      (error: unknown) =>
        error instanceof DesktopMigrationError &&
        error.kind === MigrationRefusalKind.Downgrade,
      "boot must surface the runner's Downgrade refusal unmasked"
    );
  });
});

test("ISS-5400: a refused boot leaves the store re-openable and the refusal reproducible", async () => {
  await withTempStore(async (dataDir) => {
    const first = MIGRATIONS[0];
    assert.ok(first, "migration manifest is empty");
    await seedTracking(dataDir, [
      { name: first.name, checksum: BOGUS_CHECKSUM },
    ]);

    await assert.rejects(openSqliteAgentDatabase(bootOptions(dataDir)));

    const { db } = await openMigrationDatabase(dataDir);
    try {
      const rows = await db.query<{ name: string; checksum: string }>(
        'SELECT "name", "checksum" FROM "_desktop_migrations"'
      );
      assert.equal(rows.rows.length, 1);
      assert.equal(rows.rows[0]?.name, first.name);
      assert.equal(rows.rows[0]?.checksum, BOGUS_CHECKSUM);
    } finally {
      await db.close();
    }

    await assert.rejects(
      openSqliteAgentDatabase(bootOptions(dataDir)),
      (error: unknown) =>
        error instanceof DesktopMigrationError &&
        error.kind === MigrationRefusalKind.ChecksumDrift
    );
  });
});

const CLOSE_FAILURE_MESSAGE = "ISS-5400: injected close() failure";

function bootOptionsWithFailingClose(
  dataDir: string,
  attempts: { count: number }
) {
  return {
    ...bootOptions(dataDir),
    openMigrationDatabase: async (filePath: string) => {
      const opened = await openMigrationDatabase(filePath);
      return {
        ...opened,
        db: {
          ...opened.db,
          close: async (): Promise<void> => {
            attempts.count += 1;
            await opened.db.close();
            throw new Error(CLOSE_FAILURE_MESSAGE);
          },
        },
      };
    },
  };
}

test("ISS-5400: a close() failure during cleanup cannot mask the migration refusal", async () => {
  await withTempStore(async (dataDir) => {
    const first = MIGRATIONS[0];
    assert.ok(first, "migration manifest is empty");
    await seedTracking(dataDir, [
      { name: first.name, checksum: BOGUS_CHECKSUM },
    ]);

    const attempts = { count: 0 };
    await assert.rejects(
      openSqliteAgentDatabase(bootOptionsWithFailingClose(dataDir, attempts)),
      (error: unknown) =>
        error instanceof DesktopMigrationError &&
        error.kind === MigrationRefusalKind.ChecksumDrift &&
        !error.message.includes(CLOSE_FAILURE_MESSAGE),
      "the refusal must escape even though cleanup's close() rejected; a bare `await db.close()` in the catch surfaces the close error instead"
    );

    assert.equal(attempts.count, 1, "the refusal catch must close the handle");
  });
});

test("ISS-5400: the cleanup swallow is not shaped around one refusal kind", async () => {
  await withTempStore(async (dataDir) => {
    await seedTracking(dataDir, [
      { name: "0099_from_the_future", checksum: "a".repeat(64) },
    ]);

    const attempts = { count: 0 };
    await assert.rejects(
      openSqliteAgentDatabase(bootOptionsWithFailingClose(dataDir, attempts)),
      (error: unknown) =>
        error instanceof DesktopMigrationError &&
        error.kind === MigrationRefusalKind.Downgrade &&
        !error.message.includes(CLOSE_FAILURE_MESSAGE),
      "a Downgrade refusal must also survive a failing cleanup close()"
    );
    assert.equal(attempts.count, 1, "the refusal catch must close the handle");
  });
});
