import { z } from "zod";
import {
  createSqlClient,
  endQuietly,
  MigrationRowSchema,
  quoteIdentifier,
  type SqlClient,
} from "./db-utils";
import { resolveSweepSchema } from "./invalid-index-sweep";
import { defaultListMigrationDirs } from "./preview-at-head";
import { isPreviewSchema } from "./preview-schema";

export const OwnershipPreflightDiagnostic = {
  SchemaOwnershipDrift: "schema_ownership_drift",
} as const;

export type OwnershipPreflightDiagnostic =
  (typeof OwnershipPreflightDiagnostic)[keyof typeof OwnershipPreflightDiagnostic];

const PREFLIGHT_CONNECT_TIMEOUT_MS = 15_000;

export const PREFLIGHT_STATEMENT_TIMEOUT_MS = 15_000;

const MAX_LISTED_PENDING_MIGRATIONS = 5;

const FOREIGN_OWNED_TABLES_SQL = [
  "SELECT current_user AS migrate_role, tablename, tableowner",
  "FROM pg_catalog.pg_tables",
  "WHERE schemaname = $1 AND tableowner <> current_user",
  "ORDER BY tablename",
].join("\n");

const ForeignOwnedTableRowSchema = z.object({
  migrate_role: z.string(),
  tablename: z.string(),
  tableowner: z.string(),
});

type ForeignOwnedTableRow = z.infer<typeof ForeignOwnedTableRowSchema>;

type OwnershipPreflightLogger = {
  warn: (message: string) => void;
};

export type OwnershipPreflightDeps = {
  createClient?: (databaseUrl: string) => SqlClient;
  listMigrationDirs?: () => string[];
  logger?: OwnershipPreflightLogger;
};

function defaultCreateClient(databaseUrl: string): SqlClient {
  return createSqlClient(databaseUrl, {
    connectionTimeoutMillis: PREFLIGHT_CONNECT_TIMEOUT_MS,
  });
}

function parseForeignOwnedRows(result: unknown): ForeignOwnedTableRow[] {
  const rows = (result as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) {
    throw new Error("pg_tables ownership query returned no row array");
  }
  const parsed: ForeignOwnedTableRow[] = [];
  for (const [index, raw] of rows.entries()) {
    const row = ForeignOwnedTableRowSchema.safeParse(raw);
    if (!row.success) {
      throw new Error(
        `pg_tables ownership query returned an unparseable row at index ${index}: ${
          row.error.issues[0]?.message ?? "unknown validation error"
        }`
      );
    }
    parsed.push(row.data);
  }
  return parsed;
}

async function listPendingMigrations(
  client: SqlClient,
  schemaName: string,
  allMigrationDirs: readonly string[]
): Promise<string[]> {
  const qualifiedTable = `${quoteIdentifier(schemaName)}."_prisma_migrations"`;
  const result = await client.query(
    `SELECT "migration_name", "finished_at", "rolled_back_at" FROM ${qualifiedTable}`
  );
  const rows = (result as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) {
    throw new Error("_prisma_migrations query returned no row array");
  }

  const applied = new Set<string>();
  for (const raw of rows) {
    const parsed = MigrationRowSchema.safeParse(raw);
    if (
      parsed.success &&
      parsed.data.finished_at !== null &&
      parsed.data.rolled_back_at === null
    ) {
      applied.add(parsed.data.migration_name);
    }
  }
  return allMigrationDirs.filter((name) => !applied.has(name));
}

function formatForeignOwnedTableLines(
  schemaName: string,
  foreignOwned: readonly ForeignOwnedTableRow[]
): string[] {
  return foreignOwned.map(
    (row) =>
      `  - ${quoteIdentifier(schemaName)}.${quoteIdentifier(row.tablename)} (owner: ${row.tableowner})`
  );
}

function formatPendingSummary(pending: readonly string[]): string {
  const listed = pending.slice(0, MAX_LISTED_PENDING_MIGRATIONS).join(", ");
  const overflow = pending.length - MAX_LISTED_PENDING_MIGRATIONS;
  return overflow > 0 ? `${listed} (+${overflow} more)` : listed;
}

function formatOwnershipPreflightError(input: {
  schemaName: string;
  migrateRole: string;
  foreignOwned: readonly ForeignOwnedTableRow[];
  pending: readonly string[];
}): string {
  return [
    `Migration ownership preflight failed: ${input.foreignOwned.length} table(s) in schema "${input.schemaName}" are not owned by the migrate role "${input.migrateRole}", and ${input.pending.length} migration(s) are pending.`,
    `Diagnosis: ${OwnershipPreflightDiagnostic.SchemaOwnershipDrift}`,
    "prisma migrate deploy applies bare statements without a wrapping transaction, so a mid-file ALTER on a foreign-owned table fails with SQLSTATE 42501 AFTER earlier statements have committed and wedges every later deploy (partial_committed_ddl_artifact). Failing BEFORE any DDL runs instead.",
    "Foreign-owned tables:",
    ...formatForeignOwnedTableLines(input.schemaName, input.foreignOwned),
    `Pending migrations: ${formatPendingSummary(input.pending)}`,
    "Fix, as a role that can transfer ownership (e.g. the master role), then redeploy:",
    ...input.foreignOwned.map(
      (row) =>
        `  ALTER TABLE ${quoteIdentifier(input.schemaName)}.${quoteIdentifier(row.tablename)} OWNER TO ${quoteIdentifier(input.migrateRole)};`
    ),
    "No DDL was executed and _prisma_migrations was not modified.",
  ].join("\n");
}

function formatDormantDriftWarning(input: {
  schemaName: string;
  migrateRole: string;
  foreignOwned: readonly ForeignOwnedTableRow[];
}): string {
  return [
    `⚠️ Ownership drift in schema "${input.schemaName}" (${OwnershipPreflightDiagnostic.SchemaOwnershipDrift}): ${input.foreignOwned.length} table(s) are not owned by the migrate role "${input.migrateRole}". Nothing is pending, so this deploy proceeds — but the FIRST migration to ALTER one of these tables will wedge deploys. Transfer ownership now:`,
    ...formatForeignOwnedTableLines(input.schemaName, input.foreignOwned),
  ].join("\n");
}

export async function assertMigrateRoleOwnsSchema(
  databaseUrl: string,
  schema: string | null,
  deps: OwnershipPreflightDeps = {}
): Promise<void> {
  const schemaName = resolveSweepSchema(databaseUrl, schema);
  if (isPreviewSchema(schemaName)) {
    return;
  }

  const logger = deps.logger ?? { warn: console.warn };
  const createClient = deps.createClient ?? defaultCreateClient;
  const listMigrationDirs = deps.listMigrationDirs ?? defaultListMigrationDirs;

  let foreignOwned: ForeignOwnedTableRow[] = [];
  let pending: string[] | null = null;
  let client: SqlClient | null = null;
  try {
    client = createClient(databaseUrl);
    await client.connect();
    await client.query(
      `SET statement_timeout = '${PREFLIGHT_STATEMENT_TIMEOUT_MS}ms'`
    );
    foreignOwned = parseForeignOwnedRows(
      await client.query(FOREIGN_OWNED_TABLES_SQL, [schemaName])
    );
    if (foreignOwned.length > 0) {
      pending = await listPendingMigrations(
        client,
        schemaName,
        listMigrationDirs()
      );
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const driftNote =
      foreignOwned.length > 0
        ? ` Drift WAS detected (${foreignOwned
            .map((row) => row.tablename)
            .join(", ")}) but the pending-migration state is unknown.`
        : "";
    logger.warn(
      `⚠️ Ownership preflight for schema "${schemaName}" errored (fail-open, continuing to migrate): ${detail}.${driftNote}`
    );
    return;
  } finally {
    await endQuietly(client);
  }

  if (foreignOwned.length === 0) {
    return;
  }
  const migrateRole = foreignOwned[0]?.migrate_role ?? "<current_user>";
  if (pending === null || pending.length === 0) {
    logger.warn(
      formatDormantDriftWarning({ schemaName, migrateRole, foreignOwned })
    );
    return;
  }
  throw new Error(
    formatOwnershipPreflightError({
      schemaName,
      migrateRole,
      foreignOwned,
      pending,
    })
  );
}
