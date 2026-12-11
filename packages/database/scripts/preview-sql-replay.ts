import {
  createSqlClient,
  readMigrationSql as defaultReadMigrationSql,
  endQuietly,
  migrationChecksum,
  quoteIdentifier,
  type SqlClient,
  stripConcurrentlyKeyword,
} from "./db-utils";
import {
  defaultListMigrationDirs,
  previewPendingMigrations,
} from "./preview-at-head";
import {
  ensureMigrationsTableSql,
  stampAppliedRowSql,
} from "./preview-prestamp";
import { isPreviewSchema } from "./preview-schema";

type ReplayLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
};

export type SqlReplayDeps = {
  createClient?: (databaseUrl: string) => SqlClient;
  readMigrationSql?: (migrationName: string) => string;
  listMigrationDirs?: () => string[];
  logger?: ReplayLogger;
  appliedInSchema?: string;
};

async function appliedMigrationNames(
  client: SqlClient,
  qualifiedTable: string
): Promise<Set<string>> {
  const result = await client.query(
    `SELECT "migration_name" FROM ${qualifiedTable} WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`
  );
  const rows = (result as { rows?: unknown } | null)?.rows;
  const names = new Set<string>();
  if (!Array.isArray(rows)) {
    return names;
  }
  for (const row of rows) {
    const name = (row as { migration_name?: unknown }).migration_name;
    if (typeof name === "string") {
      names.add(name);
    }
  }
  return names;
}

async function applyOneMigration(
  client: SqlClient,
  qualifiedTable: string,
  migrationName: string,
  readMigrationSql: (name: string) => string
): Promise<void> {
  const sql = readMigrationSql(migrationName);
  await client.query(stripConcurrentlyKeyword(sql));
  await client.query(stampAppliedRowSql(qualifiedTable), [
    migrationName,
    migrationChecksum(sql),
  ]);
}

export async function replayPendingMigrationsViaSql(
  databaseUrl: string,
  schema: string | null,
  deps: SqlReplayDeps = {}
): Promise<boolean> {
  const logger = deps.logger ?? { log: console.log, warn: console.warn };
  if (!(schema && isPreviewSchema(schema))) {
    return false;
  }

  const createClient = deps.createClient ?? createSqlClient;
  const readMigrationSql = deps.readMigrationSql ?? defaultReadMigrationSql;
  const listMigrationDirs = deps.listMigrationDirs ?? defaultListMigrationDirs;
  const qualifiedTable = `${quoteIdentifier(schema)}."_prisma_migrations"`;

  let client: SqlClient | null = null;
  try {
    const allMigrationDirs = listMigrationDirs();
    if (allMigrationDirs.length === 0) {
      logger.warn(
        `⚠️ No migrations found for ${schema}; falling back to migrate deploy (ISS-8039)`
      );
      return false;
    }
    allMigrationDirs.sort();

    client = createClient(databaseUrl);
    await client.connect();
    await client.query(`SET search_path TO ${quoteIdentifier(schema)}`);
    await client.query(ensureMigrationsTableSql(qualifiedTable));

    const baseline =
      deps.appliedInSchema === undefined
        ? null
        : await appliedMigrationNames(
            client,
            `${quoteIdentifier(deps.appliedInSchema)}."_prisma_migrations"`
          );
    const pending = previewPendingMigrations(
      allMigrationDirs,
      await appliedMigrationNames(client, qualifiedTable),
      new Set()
    ).filter((name) => baseline?.has(name) ?? true);
    for (const migrationName of pending) {
      await applyOneMigration(
        client,
        qualifiedTable,
        migrationName,
        readMigrationSql
      );
    }

    logger.log(
      `↪ Replayed ${pending.length}/${allMigrationDirs.length} migrations into ${schema} over one connection (ISS-8039)`
    );
    return true;
  } catch (error) {
    logger.warn(
      `⚠️ Direct SQL replay for ${schema} did not complete (${
        error instanceof Error ? error.message : String(error)
      }); falling back to migrate deploy, which resumes from the migrations already recorded (ISS-8039)`
    );
    return false;
  } finally {
    await endQuietly(client);
  }
}
