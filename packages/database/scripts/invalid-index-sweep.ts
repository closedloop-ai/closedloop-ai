import { z } from "zod";
import {
  CREATE_INDEX_HEAD_REGEX,
  clampTimeoutMs,
  createSqlClient,
  endQuietly,
  quoteIdentifier,
  type SqlClient,
} from "./db-utils";

const INVALID_INDEX_ROW_SCHEMA = z.object({
  schema: z.string(),
  name: z.string(),
  table: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  ready: z
    .boolean()
    .nullish()
    .transform((value) => value ?? null),
  definition: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

export type InvalidIndex = z.infer<typeof INVALID_INDEX_ROW_SCHEMA>;

const SWEEP_RESULT_SCHEMA = z.object({ rows: z.array(z.unknown()) });

type SweepLogger = {
  warn: (message: string) => void;
};

export type InvalidIndexSweepDeps = {
  createClient?: (
    databaseUrl: string,
    opts?: { connectionTimeoutMillis?: number }
  ) => SqlClient;
  logger?: SweepLogger;
  budgetMs?: number;
};

const SWEEP_CONNECT_TIMEOUT_MS = 15_000;
const SWEEP_STATEMENT_TIMEOUT_MS = 30_000;

export const INVALID_INDEX_SWEEP_SQL = `SELECT n.nspname AS schema, c.relname AS name, t.relname AS "table", i.indisready AS ready, pg_get_indexdef(i.indexrelid) AS definition
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND NOT i.indisvalid AND i.indislive
    AND NOT EXISTS (
      SELECT 1 FROM pg_stat_progress_create_index p
       WHERE p.index_relid = i.indexrelid
    )
    AND NOT EXISTS (
      SELECT 1 FROM pg_locks l
       WHERE l.locktype = 'relation'
         AND l.relation = i.indexrelid
         AND l.mode = 'ShareUpdateExclusiveLock'
         AND l.pid <> pg_backend_pid()
    )
  ORDER BY c.relname`;

export function resolveSweepSchema(
  databaseUrl: string,
  schema: string | null
): string {
  return readUrlSchemaParam(databaseUrl) ?? schema ?? "public";
}

function readUrlSchemaParam(databaseUrl: string): string | null {
  try {
    const param = new URL(databaseUrl).searchParams.get("schema");
    return param && param.length > 0 ? param : null;
  } catch {
    return null;
  }
}

function concurrentRebuildStatement(definition: string | null): string {
  if (definition === null) {
    return "-- definition unavailable (index dropped mid-sweep); re-run the detection query";
  }
  return definition.replace(CREATE_INDEX_HEAD_REGEX, "$1 CONCURRENTLY ");
}

function describeReadyState(ready: boolean | null): string {
  if (ready === null) {
    return "";
  }
  return ready
    ? " (built, but its validation pass never finished)"
    : " (its first build pass never finished)";
}

function describeTable(table: string | null): string {
  return table ?? "(table unknown — index dropped mid-sweep)";
}

function quoteSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function formatInvalidIndexReport(indexes: InvalidIndex[]): string {
  const lines = [
    `⚠️  ${indexes.length} INVALID index(es) found after migrate deploy — Postgres is carrying them but IGNORING them for query planning (ISS-4601).`,
    "   FIRST, confirm no build is in flight — a running `CREATE INDEX CONCURRENTLY` is also indisvalid=false, and dropping it destroys work that was about to finish:",
    "       SELECT * FROM pg_stat_progress_create_index;",
    "   THEN check whether the index's owning migration is recorded applied — the recovery differs, and guessing wrong wedges the next deploy:",
    "       SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at DESC LIMIT 20;",
    "   BOTH recovery recipes below are psql in AUTOCOMMIT — no CONCURRENTLY statement may run inside a transaction, so never from a migration file.",
    "   (a) RECORDED APPLIED — the common case: a P3018 retry no-opped `CREATE INDEX CONCURRENTLY … IF NOT EXISTS` onto the remnant. Nothing is pending, so `prisma migrate deploy` will NOT repair it and a re-run is a no-op. Use the per-index recipe below.",
    "   (b) NOT RECORDED APPLIED — the migration is fail-closed (a plain `CREATE INDEX CONCURRENTLY`, no `IF NOT EXISTS`; e.g. 20260722000000_prd536_g7_session_transcript_identity_index). Do NOT hand-rebuild it: drop the remnant and let Prisma rebuild it, or the next deploy hits SQLSTATE 42P07 and stops as `partial_committed_ddl_artifact`:",
    ...lockSafeDropLines("<schema>.<index>"),
    "       then, ONLY once that DROP has succeeded, re-run `prisma migrate deploy`, which rebuilds it CONCURRENTLY. Re-running it over a surviving remnant just hits the 42P07 above again.",
    "   Recipe for case (a), per index:",
  ];
  for (const index of indexes) {
    const qualified = `${quoteIdentifier(index.schema)}.${quoteIdentifier(index.name)}`;
    lines.push(
      `   • ${index.schema}.${index.name} on ${describeTable(index.table)}${describeReadyState(index.ready)}`,
      ...lockSafeDropLines(qualified),
      `       ${concurrentRebuildStatement(index.definition)};`,
      `       SELECT indisvalid FROM pg_index WHERE indexrelid = ${quoteSqlLiteral(qualified)}::regclass;  -- repeat if still false`
    );
  }
  return lines.join("\n");
}

export function formatMigrateCompletionLine(
  indexes: InvalidIndex[] | null
): string {
  if (indexes === null) {
    return "⚠️  Migrations completed, but the INVALID-index sweep did not run — index state UNVERIFIED (ISS-4601)";
  }
  if (indexes.length > 0) {
    const named = indexes
      .map((index) => `${index.schema}.${index.name}`)
      .join(", ");
    return `⚠️  Migrations completed, but ${indexes.length} INVALID index(es) remain — NOT a clean deploy (ISS-4601): ${named}`;
  }
  return "✓ Migrations completed successfully";
}

function parseInvalidIndexRows(result: unknown): InvalidIndex[] {
  const envelope = SWEEP_RESULT_SCHEMA.parse(result);
  const indexes: InvalidIndex[] = [];
  for (const row of envelope.rows) {
    const parsed = INVALID_INDEX_ROW_SCHEMA.safeParse(row);
    if (parsed.success) {
      indexes.push(parsed.data);
    }
  }
  return indexes;
}

export async function sweepInvalidIndexes(
  databaseUrl: string,
  schema: string | null,
  deps: InvalidIndexSweepDeps = {}
): Promise<InvalidIndex[] | null> {
  const createClient = deps.createClient ?? createSqlClient;
  const logger = deps.logger ?? { warn: console.warn };
  const target = resolveSweepSchema(databaseUrl, schema);

  let client: SqlClient | null = null;
  try {
    client = createClient(databaseUrl, {
      connectionTimeoutMillis: clampTimeoutMs(
        SWEEP_CONNECT_TIMEOUT_MS,
        deps.budgetMs
      ),
    });
    const connectStartedAt = Date.now();
    await client.connect();
    const remainingBudgetMs =
      deps.budgetMs === undefined
        ? undefined
        : Math.max(0, deps.budgetMs - (Date.now() - connectStartedAt));
    await client.query(
      `SET statement_timeout = '${clampTimeoutMs(SWEEP_STATEMENT_TIMEOUT_MS, remainingBudgetMs)}ms'`
    );
    const indexes = parseInvalidIndexRows(
      await client.query(INVALID_INDEX_SWEEP_SQL, [target])
    );
    if (indexes.length > 0) {
      logger.warn(formatInvalidIndexReport(indexes));
    }
    return indexes;
  } catch (error) {
    logger.warn(
      `⚠️  Could not sweep ${target} for INVALID indexes (ISS-4601); deploy state UNVERIFIED: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  } finally {
    await endQuietly(client);
  }
}

function lockSafeDropLines(target: string): string[] {
  return [
    "       SET lock_timeout = '5s';",
    `       DROP INDEX CONCURRENTLY IF EXISTS ${target};`,
    "       -- That DROP can FAIL on lock_timeout after 5s, and the invalid index SURVIVES the failure. Retry it, or confirm the index is gone, before running anything below — the steps below assume it succeeded.",
  ];
}
