import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import {
  type EmbeddedMigration,
  type MigrationDb,
  type MigrationStep,
  runDesktopMigrations,
} from "../src/main/database/migration/migration-runner.js";
import {
  DesktopMigrationError,
  isDbAheadOfAppError,
  MigrationRefusalKind,
} from "../src/main/lifecycle/migration-refusal.js";
import { MigrationStepOutcome } from "../src/main/telemetry/telemetry-protocol.js";

function migration(name: string, sql: string): EmbeddedMigration {
  return {
    name,
    checksum: createHash("sha256").update(sql, "utf8").digest("hex"),
    sql,
  };
}

const M1 = migration(
  "0001_init",
  "CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT);"
);
const M2 = migration(
  "0002_add_color",
  "ALTER TABLE widgets ADD COLUMN color TEXT;"
);
const BASELINE_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS widgets (id TEXT PRIMARY KEY, name TEXT, color TEXT);",
];
const BASELINE_NAMES = [M1.name, M2.name];

const G_OLD = migration(
  "0001_init",
  "CREATE TABLE IF NOT EXISTS widgets (id TEXT PRIMARY KEY, name TEXT);"
);
const S_COLOR = migration(
  "0002_add_color",
  "ALTER TABLE widgets ADD COLUMN color TEXT;"
);
const G_NEW = migration("0001_init", `${G_OLD.sql}\n${S_COLOR.sql}`);
const COLLAPSE_CONFIG = [
  { genesisName: "0001_init", supersededNames: ["0002_add_color"] },
] as const;

async function genesisChecksum(db: MigrationDb): Promise<string | undefined> {
  const result = await db.query<{ checksum: string }>(
    'SELECT "checksum" FROM "_desktop_migrations" WHERE "name" = $1',
    ["0001_init"]
  );
  return result.rows[0]?.checksum;
}

const tempDirs: string[] = [];

async function freshDb(): Promise<MigrationDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "migration-runner-"));
  tempDirs.push(dir);
  const { db } = await openMigrationDatabase(path.join(dir, "widgets.sqlite"));
  return db;
}

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function listApplied(db: MigrationDb): Promise<string[]> {
  const result = await db.query<{ name: string }>(
    'SELECT "name" FROM "_desktop_migrations" ORDER BY "name"'
  );
  return result.rows.map((row) => row.name);
}

async function tableExists(db: MigrationDb, name: string): Promise<boolean> {
  const result = await db.query<{ present: number }>(
    `SELECT EXISTS (
       SELECT 1 FROM sqlite_master
       WHERE type = 'table' AND name = $1
     ) AS present`,
    [name]
  );
  return result.rows[0]?.present === 1;
}

async function columnExists(
  db: MigrationDb,
  table: string,
  column: string
): Promise<boolean> {
  const result = await db.query<{ name: string }>(
    "SELECT name FROM pragma_table_info($1) WHERE name = $2",
    [table, column]
  );
  return result.rows.length > 0;
}

async function seedTracking(
  db: MigrationDb,
  rows: { name: string; checksum: string }[]
): Promise<void> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS "_desktop_migrations" (
       "name" TEXT PRIMARY KEY, "checksum" TEXT NOT NULL, "applied_at" TEXT NOT NULL
     );`
  );
  for (const row of rows) {
    await db.query(
      'INSERT INTO "_desktop_migrations" ("name", "checksum", "applied_at") VALUES ($1, $2, $3)',
      [row.name, row.checksum, "2026-01-01T00:00:00.000Z"]
    );
  }
}

test("fresh install applies all migrations in order", async () => {
  const db = await freshDb();
  const outcome = await runDesktopMigrations(db, {
    migrations: [M1, M2],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
  });

  assert.deepEqual(outcome.applied, [M1.name, M2.name]);
  assert.deepEqual(outcome.baselined, []);
  assert.deepEqual(await listApplied(db), [M1.name, M2.name]);
  assert.ok(await columnExists(db, "widgets", "color"));
});

test("existing pre-runner install is baselined without executing migrations", async () => {
  const db = await freshDb();
  await db.exec(
    "CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT, color TEXT);"
  );

  const outcome = await runDesktopMigrations(db, {
    migrations: [M1, M2],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
  });

  assert.deepEqual(outcome.baselined, [M1.name, M2.name]);
  assert.deepEqual(outcome.applied, []);
  assert.deepEqual(await listApplied(db), [M1.name, M2.name]);
});

test("a sentinel-present install is baselined (records, does not execute)", async () => {
  const db = await freshDb();
  await db.exec("CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT);");

  const outcome = await runDesktopMigrations(db, {
    migrations: [M1, M2],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
  });

  assert.equal(await columnExists(db, "widgets", "color"), false);
  assert.deepEqual(outcome.baselined, [M1.name, M2.name]);
  assert.deepEqual(outcome.applied, []);
  assert.deepEqual(await listApplied(db), [M1.name, M2.name]);
});

test("pending migration applies on an already-managed install", async () => {
  const db = await freshDb();
  await runDesktopMigrations(db, {
    migrations: [M1],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
  });

  const outcome = await runDesktopMigrations(db, {
    migrations: [M1, M2],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
  });

  assert.deepEqual(outcome.applied, [M2.name]);
  assert.deepEqual(await listApplied(db), [M1.name, M2.name]);
  assert.ok(await columnExists(db, "widgets", "color"));
});

test("re-running with no pending migrations is a no-op", async () => {
  const db = await freshDb();
  const config = {
    migrations: [M1, M2],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
  };
  await runDesktopMigrations(db, config);
  const outcome = await runDesktopMigrations(db, config);
  assert.deepEqual(outcome.applied, []);
  assert.deepEqual(outcome.baselined, []);
});

test("a failing migration rolls back wholesale, leaving the prior version intact", async () => {
  const db = await freshDb();
  const bad = migration(
    "0002_bad",
    "CREATE TABLE temp_bad (id TEXT PRIMARY KEY);\nINSERT INTO does_not_exist (id) VALUES ('x');"
  );

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [M1, bad],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    })
  );

  assert.deepEqual(await listApplied(db), [M1.name]);
  assert.equal(await tableExists(db, "temp_bad"), false);
});

test("a failing migration reports a `failed` step before it rethrows (ISS-6339)", async () => {
  const db = await freshDb();
  const bad = migration(
    "0002_bad",
    "CREATE TABLE temp_bad (id TEXT PRIMARY KEY);\nINSERT INTO does_not_exist (id) VALUES ('x');"
  );
  const steps: MigrationStep[] = [];

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [M1, bad],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
      onStep: (step) => steps.push(step),
    })
  );

  assert.deepEqual(
    steps.map((step) => [step.name, step.outcome]),
    [
      [M1.name, MigrationStepOutcome.Applied],
      [bad.name, MigrationStepOutcome.Failed],
    ]
  );
  for (const step of steps) {
    assert.ok(Number.isInteger(step.durationMs) && step.durationMs >= 0);
  }
});

test("a sink that throws cannot turn a committed migration into a refusal (ISS-6339)", async () => {
  const db = await freshDb();

  const outcome = await runDesktopMigrations(db, {
    migrations: [M1],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: BASELINE_NAMES,
    legacySentinelTable: "widgets",
    onStep: () => {
      throw new Error("telemetry transport is down");
    },
  });

  assert.deepEqual(outcome.applied, [M1.name]);
  assert.deepEqual(await listApplied(db), [M1.name]);
});

test("refuses on checksum drift", async () => {
  const db = await freshDb();
  await db.exec(M1.sql);
  await seedTracking(db, [{ name: M1.name, checksum: "0".repeat(64) }]);

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [M1],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    }),
    (error: unknown) =>
      error instanceof DesktopMigrationError &&
      error.kind === MigrationRefusalKind.ChecksumDrift
  );
});

test("refuses on downgrade (DB has a migration the bundle lacks)", async () => {
  const db = await freshDb();
  await seedTracking(db, [
    { name: M1.name, checksum: M1.checksum },
    { name: "0099_from_the_future", checksum: "a".repeat(64) },
  ]);

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [M1],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    }),
    (error: unknown) =>
      error instanceof DesktopMigrationError &&
      error.kind === MigrationRefusalKind.Downgrade
  );
});

const FUTURE_A = {
  name: "0019_agent_component_content",
  checksum: "a".repeat(64),
};
const FUTURE_B = {
  name: "0053_drop_artifact_enrichment_columns",
  checksum: "b".repeat(64),
};

async function refusalFrom(
  seeded: readonly { name: string; checksum: string }[]
): Promise<unknown> {
  const db = await freshDb();
  await seedTracking(db, [...seeded]);
  try {
    await runDesktopMigrations(db, {
      migrations: [M1],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    });
  } catch (error) {
    return error;
  }
  return null;
}

test("downgrade verdict names every unknown migration, stably ordered", async () => {
  const base = { name: M1.name, checksum: M1.checksum };
  const forwardError = await refusalFrom([base, FUTURE_A, FUTURE_B]);
  const reversedError = await refusalFrom([base, FUTURE_B, FUTURE_A]);

  assert.ok(forwardError instanceof DesktopMigrationError);
  assert.ok(reversedError instanceof DesktopMigrationError);
  assert.equal(forwardError.kind, MigrationRefusalKind.Downgrade);
  assert.equal(reversedError.kind, MigrationRefusalKind.Downgrade);

  const forward = forwardError.message;
  assert.ok(forward.includes(FUTURE_A.name));
  assert.ok(forward.includes(FUTURE_B.name));
  assert.ok(
    forward.indexOf(FUTURE_A.name) < forward.indexOf(FUTURE_B.name),
    `expected ${FUTURE_A.name} before ${FUTURE_B.name} in: ${forward}`
  );
  assert.equal(reversedError.message, forward);
});

test("checksum-drift verdict names every drifted migration, stably ordered", async () => {
  const driftA = { name: M1.name, checksum: "c".repeat(64) };
  const driftB = { name: M2.name, checksum: "d".repeat(64) };
  const run = async (seeded: readonly { name: string; checksum: string }[]) => {
    const db = await freshDb();
    await seedTracking(db, [...seeded]);
    try {
      await runDesktopMigrations(db, {
        migrations: [M1, M2],
        baselineStatements: BASELINE_STATEMENTS,
        baselineMigrations: BASELINE_NAMES,
        legacySentinelTable: "widgets",
      });
    } catch (error) {
      return error;
    }
    return null;
  };

  const forwardError = await run([driftA, driftB]);
  const reversedError = await run([driftB, driftA]);

  assert.ok(forwardError instanceof DesktopMigrationError);
  assert.ok(reversedError instanceof DesktopMigrationError);
  assert.equal(forwardError.kind, MigrationRefusalKind.ChecksumDrift);

  const forward = forwardError.message;
  assert.ok(forward.includes(M1.name));
  assert.ok(forward.includes(M2.name));
  assert.ok(forward.indexOf(M1.name) < forward.indexOf(M2.name), forward);
  assert.equal(reversedError.message, forward);
  assert.ok(forward.includes(driftA.checksum.slice(0, 12)));
  assert.ok(forward.includes(M1.checksum.slice(0, 12)));
});

const TS_SLOT_0004 = migration(
  "20260619220000_add_genai_prices_pricing_source",
  "ALTER TABLE widgets ADD COLUMN pricing_source TEXT;"
);
const AFTER_TS_SLOT = migration(
  "0005_add_widget_size",
  "ALTER TABLE widgets ADD COLUMN size TEXT;"
);

test("drift verdict follows bundle order, not name order", async () => {
  const db = await freshDb();
  const recordedTs = "e".repeat(64);
  await seedTracking(db, [
    { name: M1.name, checksum: M1.checksum },
    { name: TS_SLOT_0004.name, checksum: recordedTs },
    { name: AFTER_TS_SLOT.name, checksum: "f".repeat(64) },
  ]);

  let caught: unknown = null;
  try {
    await runDesktopMigrations(db, {
      migrations: [M1, TS_SLOT_0004, AFTER_TS_SLOT],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    });
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof DesktopMigrationError);
  assert.equal(caught.kind, MigrationRefusalKind.ChecksumDrift);
  const message = caught.message;
  assert.ok(
    message.indexOf(TS_SLOT_0004.name) < message.indexOf(AFTER_TS_SLOT.name),
    `expected ${TS_SLOT_0004.name} before ${AFTER_TS_SLOT.name} in: ${message}`
  );
  assert.ok(message.includes(recordedTs.slice(0, 12)));
  assert.ok(message.includes(TS_SLOT_0004.checksum.slice(0, 12)));
});

test("refuses on baseline_missing (baseline migration absent from manifest)", async () => {
  const db = await freshDb();
  await db.exec("CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT);");

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [M2],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    }),
    (error: unknown) =>
      error instanceof DesktopMigrationError &&
      error.kind === MigrationRefusalKind.BaselineMissing
  );
});

test("refuses on a gapped history (later migration applied, earlier missing)", async () => {
  const db = await freshDb();
  await seedTracking(db, [{ name: M2.name, checksum: M2.checksum }]);

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [M1, M2],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: BASELINE_NAMES,
      legacySentinelTable: "widgets",
    }),
    (error: unknown) =>
      error instanceof DesktopMigrationError &&
      error.kind === MigrationRefusalKind.HistoryGap
  );
});

test("self-heals a pre-collapse history by rebaselining superseded migrations into the genesis", async () => {
  const db = await freshDb();
  await db.exec(
    "CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT, color TEXT);"
  );
  await seedTracking(db, [
    { name: G_OLD.name, checksum: G_OLD.checksum },
    { name: S_COLOR.name, checksum: S_COLOR.checksum },
  ]);

  const outcome = await runDesktopMigrations(db, {
    migrations: [G_NEW],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: [],
    collapsedMigrations: COLLAPSE_CONFIG,
    legacySentinelTable: "widgets",
  });

  assert.deepEqual(outcome.rebaselined, [S_COLOR.name]);
  assert.deepEqual(outcome.applied, []);
  assert.deepEqual(await listApplied(db), [G_NEW.name]);
  assert.equal(await genesisChecksum(db), G_NEW.checksum);
  assert.ok(await columnExists(db, "widgets", "color"));
});

test("does not rebaseline a partial pre-collapse history; refuses safely", async () => {
  const db = await freshDb();
  await db.exec(
    "CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT, color TEXT);"
  );
  await seedTracking(db, [
    { name: G_OLD.name, checksum: G_OLD.checksum },
    { name: S_COLOR.name, checksum: S_COLOR.checksum },
  ]);

  await assert.rejects(
    runDesktopMigrations(db, {
      migrations: [G_NEW],
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: [],
      collapsedMigrations: [
        {
          genesisName: "0001_init",
          supersededNames: ["0002_add_color", "0003_add_size"],
        },
      ],
      legacySentinelTable: "widgets",
    }),
    (error: unknown) =>
      error instanceof DesktopMigrationError &&
      error.kind === MigrationRefusalKind.ChecksumDrift
  );

  assert.deepEqual(await listApplied(db), [G_OLD.name, S_COLOR.name]);
  assert.equal(await genesisChecksum(db), G_OLD.checksum);
});

async function refusalFromBundle(
  seeded: readonly { name: string; checksum: string }[],
  migrations: readonly EmbeddedMigration[]
): Promise<unknown> {
  const db = await freshDb();
  await seedTracking(db, [...seeded]);
  try {
    await runDesktopMigrations(db, {
      migrations,
      baselineStatements: BASELINE_STATEMENTS,
      baselineMigrations: [],
      legacySentinelTable: "widgets",
    });
  } catch (error) {
    return error;
  }
  return null;
}

test("an ahead store whose genesis a newer build collapsed still reports downgrade", async () => {
  const ahead = [FUTURE_A, FUTURE_B];
  const preCollapseBundle = [G_OLD, S_COLOR];

  const collapsedGenesis = await refusalFromBundle(
    [{ name: G_NEW.name, checksum: G_NEW.checksum }, ...ahead],
    preCollapseBundle
  );
  assert.ok(collapsedGenesis instanceof DesktopMigrationError);
  assert.equal(collapsedGenesis.kind, MigrationRefusalKind.Downgrade);
  assert.equal(isDbAheadOfAppError(collapsedGenesis), true);
  assert.ok(collapsedGenesis.message.includes(FUTURE_A.name));
  assert.ok(collapsedGenesis.message.includes(FUTURE_B.name));
  assert.ok(collapsedGenesis.message.includes(G_OLD.name));

  const intactGenesis = await refusalFromBundle(
    [{ name: G_OLD.name, checksum: G_OLD.checksum }, ...ahead],
    preCollapseBundle
  );
  assert.ok(intactGenesis instanceof DesktopMigrationError);
  assert.equal(intactGenesis.kind, MigrationRefusalKind.Downgrade);
  assert.ok(!intactGenesis.message.includes("no longer match"));
});

test("collapsed-migration reconcile is a no-op on a clean genesis-only install", async () => {
  const db = await freshDb();
  const config = {
    migrations: [G_NEW],
    baselineStatements: BASELINE_STATEMENTS,
    baselineMigrations: [],
    collapsedMigrations: COLLAPSE_CONFIG,
    legacySentinelTable: "widgets",
  };

  const first = await runDesktopMigrations(db, config);
  assert.deepEqual(first.applied, [G_NEW.name]);
  assert.deepEqual(first.rebaselined, []);

  const second = await runDesktopMigrations(db, config);
  assert.deepEqual(second.applied, []);
  assert.deepEqual(second.rebaselined, []);
  assert.deepEqual(await listApplied(db), [G_NEW.name]);
});
