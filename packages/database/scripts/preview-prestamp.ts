import { z } from "zod";
import {
  createSqlClient,
  readMigrationSql as defaultReadMigrationSql,
  endQuietly,
  migrationChecksum,
  quoteIdentifier,
  type SqlClient,
} from "./db-utils";
import {
  migrationsToPrestampForPreview,
  PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS,
} from "./preview-heavy-migrations";

export function ensureMigrationsTableSql(qualifiedTable: string): string {
  return `CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
    "id" VARCHAR(36) NOT NULL,
    "checksum" VARCHAR(64) NOT NULL,
    "finished_at" TIMESTAMPTZ,
    "migration_name" VARCHAR(255) NOT NULL,
    "logs" TEXT,
    "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "_prisma_migrations_pkey" PRIMARY KEY ("id")
  )`;
}

export function stampAppliedRowSql(qualifiedTable: string): string {
  return `INSERT INTO ${qualifiedTable}
      ("id", "checksum", "migration_name", "started_at", "finished_at", "applied_steps_count")
    SELECT gen_random_uuid()::text, $2::varchar, $1::varchar, now(), now(), 1
    WHERE NOT EXISTS (
      SELECT 1 FROM ${qualifiedTable} d
      WHERE d."migration_name" = $1::varchar AND d."finished_at" IS NOT NULL
    )`;
}

export type PrestampClient = SqlClient;

type PrestampLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
};

export type PrestampDeps = {
  createClient?: (databaseUrl: string) => PrestampClient;
  readMigrationSql?: (migrationName: string) => string;
  logger?: PrestampLogger;
  freshSchema?: boolean;
};

function rowCountOf(result: unknown): number {
  const count = (result as { rowCount?: number | null } | null)?.rowCount;
  return typeof count === "number" ? count : 0;
}

function checksumForStamp(
  migrationName: string,
  deps: {
    readMigrationSql: (migrationName: string) => string;
    mustStamp: ReadonlySet<string>;
    logger: PrestampLogger;
  }
): string | null {
  try {
    return migrationChecksum(deps.readMigrationSql(migrationName));
  } catch (readError) {
    if (deps.mustStamp.has(migrationName)) {
      throw readError;
    }
    deps.logger.warn(
      `⚠️ Pre-stamp could not read ${migrationName} (continuing; its CONCURRENTLY build will run): ${
        readError instanceof Error ? readError.message : String(readError)
      }`
    );
    return null;
  }
}

export async function prestampSkippableMigrationsViaSql(
  databaseUrl: string,
  schema: string | null,
  deps: PrestampDeps = {}
): Promise<void> {
  const migrations = migrationsToPrestampForPreview(schema, {
    freshSchema: deps.freshSchema === true,
  });
  if (migrations.length === 0 || !schema) {
    return;
  }

  const createClient = deps.createClient ?? createSqlClient;
  const readMigrationSql = deps.readMigrationSql ?? defaultReadMigrationSql;
  const logger = deps.logger ?? { log: console.log, warn: console.warn };
  const qualifiedTable = `${quoteIdentifier(schema)}."_prisma_migrations"`;
  const mustStamp = new Set<string>(
    PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS
  );
  const plainBuildInScope = migrations.some((name) => mustStamp.has(name));

  let client: SqlClient | null = null;
  try {
    client = createClient(databaseUrl);
    await client.connect();
    if (
      deps.freshSchema !== true &&
      (await hasTablesButNoMigrationHistory(client, schema))
    ) {
      logger.warn(
        `⚠️ ${schema} holds tables but no migration history — declining to pre-stamp so migrate deploy raises P3005 and its reset + re-clone recovery runs (ISS-6466)`
      );
      return;
    }
    await client.query(ensureMigrationsTableSql(qualifiedTable));
    for (const migrationName of migrations) {
      const checksum = checksumForStamp(migrationName, {
        readMigrationSql,
        mustStamp,
        logger,
      });
      if (checksum === null) {
        continue;
      }
      const inserted = await client.query(stampAppliedRowSql(qualifiedTable), [
        migrationName,
        checksum,
      ]);
      if (rowCountOf(inserted) > 0) {
        logger.log(
          `↪ Pre-stamped ${migrationName} as applied on ${schema} (lock-free preview skip)`
        );
      } else {
        logger.log(
          `↪ ${migrationName} already applied on ${schema} (lock-free preview skip already in effect)`
        );
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (plainBuildInScope) {
      throw new Error(
        `Lock-free pre-stamp failed with a plain-build migration in scope; refusing to proceed so migrate deploy does not run a CONCURRENTLY build that re-arms the P1002 storm: ${message}`
      );
    }
    logger.warn(
      `⚠️ Lock-free pre-stamp failed (continuing; CONCURRENTLY build will run): ${message}`
    );
  } finally {
    await endQuietly(client);
  }
}

export const TABLES_WITHOUT_MIGRATION_HISTORY_SQL = `SELECT
    count(*) FILTER (WHERE c.relname <> '_prisma_migrations') > 0
      AND count(*) FILTER (WHERE c.relname = '_prisma_migrations') = 0
      AS "unbaselined"
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relkind = 'r'`;

const UnbaselinedProbeRowSchema = z.object({ unbaselined: z.boolean() });

async function hasTablesButNoMigrationHistory(
  client: SqlClient,
  schema: string
): Promise<boolean> {
  const result = await client.query(TABLES_WITHOUT_MIGRATION_HISTORY_SQL, [
    schema,
  ]);
  const rows = (result as { rows?: unknown } | null)?.rows;
  const parsed = UnbaselinedProbeRowSchema.safeParse(
    Array.isArray(rows) ? rows[0] : rows
  );
  if (!parsed.success) {
    throw new Error(
      `Migration-history probe for ${schema} returned an unusable row; cannot tell whether pre-stamping would mask a P3005 reset (ISS-6466)`
    );
  }
  return parsed.data.unbaselined;
}
