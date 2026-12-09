import { performance } from "node:perf_hooks";
import {
  DesktopMigrationError,
  MigrationRefusalKind,
} from "../../lifecycle/migration-refusal.js";
import {
  type MigrationStepDiagnostics,
  MigrationStepOutcome,
} from "../../telemetry/telemetry-protocol.js";

type MigrationExecutor = {
  exec(query: string): Promise<unknown>;
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    query: string,
    params?: unknown[]
  ): Promise<{ rows: T[] }>;
};

export type MigrationDb = MigrationExecutor & {
  transaction<T>(callback: (tx: MigrationExecutor) => Promise<T>): Promise<T>;
};

export type EmbeddedMigration = {
  readonly name: string;
  readonly checksum: string;
  readonly sql: string;
};

export type CollapsedMigration = {
  readonly genesisName: string;
  readonly supersededNames: readonly string[];
};

export type RunMigrationsOptions = {
  migrations: readonly EmbeddedMigration[];
  baselineStatements: readonly string[];
  baselineMigrations: readonly string[];
  collapsedMigrations?: readonly CollapsedMigration[];
  legacySentinelTable?: string;
  now?: () => string;
  log?: (message: string) => void;
  onStep?: (step: MigrationStep) => void;
};

export type MigrationStep = MigrationStepDiagnostics;

export type MigrationOutcome = {
  readonly baselined: readonly string[];
  readonly applied: readonly string[];
  readonly rebaselined: readonly string[];
};

const TRACKING_TABLE = '"_desktop_migrations"';

const CREATE_TRACKING_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS ${TRACKING_TABLE} (
  "name" TEXT PRIMARY KEY,
  "checksum" TEXT NOT NULL,
  "applied_at" TEXT NOT NULL
);`;

export async function runDesktopMigrations(
  db: MigrationDb,
  options: RunMigrationsOptions
): Promise<MigrationOutcome> {
  const now = options.now ?? (() => new Date().toISOString());
  const log = options.log ?? (() => undefined);
  const sentinel = options.legacySentinelTable ?? "sessions";

  await db.exec(CREATE_TRACKING_TABLE_SQL);

  let applied = await readAppliedMigrations(db);

  let baselined: readonly string[] = [];
  if (applied.size === 0 && (await tableExists(db, sentinel))) {
    baselined = await baselineExistingInstall(db, options, now, log);
    applied = await readAppliedMigrations(db);
  }

  const rebaselined = await reconcileCollapsedMigrations(
    db,
    options.migrations,
    options.collapsedMigrations,
    applied,
    log
  );
  if (rebaselined.length > 0) {
    applied = await readAppliedMigrations(db);
  }

  assertHistoryIsForwardCompatible(
    applied,
    options.migrations,
    options.collapsedMigrations
  );

  const appliedNow = await applyPendingMigrations(
    db,
    options.migrations,
    applied,
    now,
    log,
    options.onStep
  );

  return { baselined, applied: appliedNow, rebaselined };
}

async function reconcileCollapsedMigrations(
  db: MigrationDb,
  migrations: readonly EmbeddedMigration[],
  collapsed: readonly CollapsedMigration[] | undefined,
  applied: ReadonlyMap<string, string>,
  log: (message: string) => void
): Promise<readonly string[]> {
  if (!collapsed || collapsed.length === 0) {
    return [];
  }
  const byName = new Map(migrations.map((m) => [m.name, m]));
  const rebaselined: string[] = [];
  for (const { genesisName, supersededNames } of collapsed) {
    const genesis = byName.get(genesisName);
    if (!(genesis && applied.has(genesisName))) {
      continue;
    }

    const stillShipped = supersededNames.filter((name) => byName.has(name));
    if (stillShipped.length > 0) {
      log(
        `collapsed-migration reconcile skipped for ${genesisName}: superseded name(s) still in the bundle (${stillShipped.join(", ")})`
      );
      continue;
    }

    const present = supersededNames.filter((name) => applied.has(name));
    if (present.length === 0) {
      continue;
    }
    if (present.length !== supersededNames.length) {
      log(
        `collapsed-migration reconcile skipped for ${genesisName}: partial pre-collapse history (${present.length}/${supersededNames.length} superseded migrations recorded)`
      );
      continue;
    }

    await db.transaction(async (tx) => {
      for (const name of supersededNames) {
        await tx.query(`DELETE FROM ${TRACKING_TABLE} WHERE "name" = $1`, [
          name,
        ]);
      }
      await tx.query(
        `UPDATE ${TRACKING_TABLE} SET "checksum" = $1 WHERE "name" = $2`,
        [genesis.checksum, genesisName]
      );
    });
    rebaselined.push(...supersededNames);
    log(
      `rebaselined ${supersededNames.length} superseded migration(s) into ${genesisName} and advanced its checksum (no DDL executed)`
    );
  }
  return rebaselined;
}

async function readAppliedMigrations(
  db: MigrationDb
): Promise<Map<string, string>> {
  const result = await db.query<{ name: string; checksum: string }>(
    `SELECT "name", "checksum" FROM ${TRACKING_TABLE}`
  );
  return new Map(result.rows.map((row) => [row.name, row.checksum]));
}

async function tableExists(
  db: MigrationDb,
  tableName: string
): Promise<boolean> {
  const result = await db.query<{ present: number }>(
    `SELECT EXISTS (
       SELECT 1 FROM sqlite_master
       WHERE type = 'table' AND name = $1
     ) AS present`,
    [tableName]
  );
  return result.rows[0]?.present === 1;
}

async function baselineExistingInstall(
  db: MigrationDb,
  options: RunMigrationsOptions,
  now: () => string,
  log: (message: string) => void
): Promise<readonly string[]> {
  const byName = new Map(options.migrations.map((m) => [m.name, m]));
  const appliedAt = now();
  await db.transaction(async (tx) => {
    for (const statement of options.baselineStatements) {
      await tx.exec(statement);
    }
    for (const name of options.baselineMigrations) {
      const migration = byName.get(name);
      if (!migration) {
        throw new DesktopMigrationError(
          MigrationRefusalKind.BaselineMissing,
          `Baseline migration "${name}" is missing from the bundled manifest — the build is inconsistent.`
        );
      }
      await tx.query(
        `INSERT INTO ${TRACKING_TABLE} ("name", "checksum", "applied_at")
         VALUES ($1, $2, $3) ON CONFLICT ("name") DO NOTHING`,
        [migration.name, migration.checksum, appliedAt]
      );
    }
  });
  log(
    `baselined existing install: recorded ${options.baselineMigrations.length} migration(s) as applied without executing`
  );
  return [...options.baselineMigrations];
}

function assertHistoryIsForwardCompatible(
  applied: ReadonlyMap<string, string>,
  migrations: readonly EmbeddedMigration[],
  collapsed: readonly CollapsedMigration[] | undefined
): void {
  const bundledNames = new Set(migrations.map((m) => m.name));

  const drifted = migrations.flatMap((migration) => {
    const recorded = applied.get(migration.name);
    if (recorded === undefined || recorded === migration.checksum) {
      return [];
    }
    return [{ name: migration.name, recorded, bundled: migration.checksum }];
  });

  const unknown = [...applied.keys()]
    .filter((name) => !bundledNames.has(name))
    .sort();
  const supersededNames = new Set(
    (collapsed ?? []).flatMap((entry) => entry.supersededNames)
  );
  const unexplained = unknown.filter((name) => !supersededNames.has(name));

  if (unexplained.length > 0) {
    throw new DesktopMigrationError(
      MigrationRefusalKind.Downgrade,
      describeUnknownMigrations(unknown, drifted)
    );
  }
  if (drifted.length > 0) {
    throw new DesktopMigrationError(
      MigrationRefusalKind.ChecksumDrift,
      describeDriftedMigrations(drifted)
    );
  }
  if (unknown.length > 0) {
    throw new DesktopMigrationError(
      MigrationRefusalKind.Downgrade,
      describeUnknownMigrations(unknown, [])
    );
  }

  let sawPending = false;
  for (const migration of migrations) {
    if (applied.has(migration.name)) {
      if (sawPending) {
        throw new DesktopMigrationError(
          MigrationRefusalKind.HistoryGap,
          `Migration "${migration.name}" is recorded as applied, but an earlier migration in the bundle is not. ` +
            "The local migration history has a gap; refusing to continue to avoid out-of-order application."
        );
      }
    } else {
      sawPending = true;
    }
  }
}

const DUPLICATE_COLUMN_PATTERN = /duplicate column name/i;
const NO_SUCH_COLUMN_PATTERN = /no such column/i;
const DROP_COLUMN_STATEMENT_PATTERN = /\bDROP\s+COLUMN\b/i;

function isIdempotentReapplyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    DUPLICATE_COLUMN_PATTERN.test(message) ||
    NO_SUCH_COLUMN_PATTERN.test(message)
  );
}

function isAlreadyAppliedStatement(
  statement: string,
  error: unknown,
  laterDroppedColumns: ReadonlySet<string>
): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (DUPLICATE_COLUMN_PATTERN.test(message)) {
    return true;
  }
  if (!NO_SUCH_COLUMN_PATTERN.test(message)) {
    return false;
  }
  if (DROP_COLUMN_STATEMENT_PATTERN.test(statement)) {
    return true;
  }
  const missing = MISSING_COLUMN_NAME_PATTERN.exec(message)?.[1];
  return missing !== undefined && laterDroppedColumns.has(missing);
}

const MISSING_COLUMN_NAME_PATTERN = /no such column:\s*"?(?:[\w"]+\.)?"?(\w+)/i;

const DROP_COLUMN_TARGET_PATTERN =
  /\bDROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?"?(\w+)"?/gi;

function collectDroppedColumns(sql: string): string[] {
  const dropped: string[] = [];
  for (const match of sql.matchAll(DROP_COLUMN_TARGET_PATTERN)) {
    dropped.push(match[1]);
  }
  return dropped;
}

function buildLaterDroppedColumns(
  migrations: readonly EmbeddedMigration[]
): ReadonlySet<string>[] {
  const suffix: ReadonlySet<string>[] = new Array(migrations.length);
  let accumulated = new Set<string>();
  for (let index = migrations.length - 1; index >= 0; index--) {
    suffix[index] = accumulated;
    const dropped = collectDroppedColumns(migrations[index].sql);
    if (dropped.length > 0) {
      accumulated = new Set([...accumulated, ...dropped]);
    }
  }
  return suffix;
}

const LINE_COMMENT_PATTERN = /--[^\n]*/g;
function splitSqlStatements(sql: string): string[] {
  return sql
    .replace(LINE_COMMENT_PATTERN, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

async function applyPendingMigrations(
  db: MigrationDb,
  migrations: readonly EmbeddedMigration[],
  applied: ReadonlyMap<string, string>,
  now: () => string,
  log: (message: string) => void,
  onStep?: (step: MigrationStep) => void
): Promise<readonly string[]> {
  const appliedNow: string[] = [];
  const laterDroppedColumns = buildLaterDroppedColumns(migrations);
  for (const [index, migration] of migrations.entries()) {
    if (applied.has(migration.name)) {
      continue;
    }
    const startedAt = performance.now();
    let outcome: MigrationStepOutcome = MigrationStepOutcome.Applied;
    try {
      outcome = await applyOneMigration(
        db,
        migration,
        laterDroppedColumns[index],
        now,
        log
      );
    } catch (error) {
      reportStep(
        onStep,
        migration.name,
        MigrationStepOutcome.Failed,
        startedAt
      );
      throw error;
    }
    appliedNow.push(migration.name);
    reportStep(onStep, migration.name, outcome, startedAt);
    log(`applied migration ${migration.name}`);
  }
  return appliedNow;
}

async function applyOneMigration(
  db: MigrationDb,
  migration: EmbeddedMigration,
  laterDroppedColumns: ReadonlySet<string>,
  now: () => string,
  log: (message: string) => void
): Promise<MigrationStepOutcome> {
  try {
    await db.transaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.query(
        `INSERT INTO ${TRACKING_TABLE} ("name", "checksum", "applied_at")
           VALUES ($1, $2, $3)`,
        [migration.name, migration.checksum, now()]
      );
    });
  } catch (error) {
    if (!isIdempotentReapplyError(error)) {
      throw error;
    }
    await db.transaction(async (tx) => {
      for (const statement of splitSqlStatements(migration.sql)) {
        try {
          await tx.exec(statement);
        } catch (statementError) {
          if (
            !isAlreadyAppliedStatement(
              statement,
              statementError,
              laterDroppedColumns
            )
          ) {
            throw statementError;
          }
        }
      }
      await tx.query(
        `INSERT INTO ${TRACKING_TABLE} ("name", "checksum", "applied_at")
           VALUES ($1, $2, $3)
           ON CONFLICT ("name") DO NOTHING`,
        [migration.name, migration.checksum, now()]
      );
    });
    log(
      `migration ${migration.name} re-applied idempotently (already present)`
    );
    return MigrationStepOutcome.Reapplied;
  }
  return MigrationStepOutcome.Applied;
}

function reportStep(
  onStep: ((step: MigrationStep) => void) | undefined,
  name: string,
  outcome: MigrationStepOutcome,
  startedAt: number
): void {
  if (!onStep) {
    return;
  }
  try {
    onStep({
      name,
      outcome,
      durationMs: Math.round(performance.now() - startedAt),
    });
  } catch {}
}

type DriftedMigration = {
  readonly name: string;
  readonly recorded: string;
  readonly bundled: string;
};

function quoteNames(names: readonly string[]): string {
  return names.map((name) => `"${name}"`).join(", ");
}

function describeUnknownMigrations(
  names: readonly string[],
  alsoDrifted: readonly DriftedMigration[]
): string {
  const subject =
    names.length === 1
      ? `migration ${quoteNames(names)}`
      : `${names.length} migrations this version of Closedloop does not include: ${quoteNames(names)}`;
  const clause =
    names.length === 1
      ? `${subject}, which this version of Closedloop does not include.`
      : `${subject}.`;
  const drift =
    alsoDrifted.length === 0
      ? ""
      : ` ${alsoDrifted.length} recorded migration(s) also no longer match this build's SQL (${quoteNames(alsoDrifted.map((entry) => entry.name))}), which a migration squash in that newer build would explain.`;
  return `The local database has ${clause}${drift} The database was created by a newer version — please update Closedloop.`;
}

function describeDriftedMigrations(
  drifted: readonly DriftedMigration[]
): string {
  const names = drifted.map((entry) => entry.name);
  const [first] = drifted;
  const detail =
    drifted.length === 1
      ? `Migration ${quoteNames(names)} was modified after being applied`
      : `${drifted.length} migrations were modified after being applied (${quoteNames(names)}); the first of them, "${first.name}",`;
  return `${detail} (recorded checksum ${first.recorded.slice(0, 12)}, bundled ${first.bundled.slice(0, 12)}). Refusing to continue to avoid corrupting the local database.`;
}
