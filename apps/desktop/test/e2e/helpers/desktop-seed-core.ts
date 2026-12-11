import path from "node:path";
import { createClient } from "@libsql/client";
import { connectionPragmaStatements } from "../../../src/main/database/connection-pragmas.js";
import { MIGRATIONS } from "../../../src/main/database/migration/migrations-manifest.js";

export const AGENT_DB_FILENAME = "agent-dashboard.sqlite";

export const MIGRATION_TRACKING_TABLE = "_desktop_migrations";

export const SEED_SCHEMA_POLL_INTERVAL_MS = 250;

export const SEED_SCHEMA_TIMEOUT_MS = 30_000;

const SQLITE_BUSY_ERROR = "SQLITE_BUSY";
const SQLITE_LOCKED_MESSAGE = "database is locked";
const SQLITE_MISSING_TABLE_MESSAGE = "no such table";

const SEED_PRAGMA_PATTERN =
  /^PRAGMA (?:busy_timeout|journal_mode|foreign_keys)=/;

export type SeedClient = ReturnType<typeof createClient>;

export function branchesDbPath(userDataDir: string): string {
  return path.join(userDataDir, AGENT_DB_FILENAME);
}

export function openSeedClient(userDataDir: string): SeedClient {
  return createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isSqliteBusyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes(SQLITE_BUSY_ERROR) ||
    message.includes(SQLITE_LOCKED_MESSAGE)
  );
}

export async function applyDesktopSeedPragmas(
  client: SeedClient
): Promise<void> {
  for (const pragma of connectionPragmaStatements("writer").filter(
    (statement) => SEED_PRAGMA_PATTERN.test(statement)
  )) {
    await client.execute(pragma);
  }
}

export async function applyDesktopBusyTimeout(
  client: SeedClient
): Promise<void> {
  await client.execute("PRAGMA busy_timeout=15000");
}

export async function getMissingColumns(
  client: SeedClient,
  tableName: string,
  requiredColumns: readonly string[]
): Promise<string[]> {
  const rs = await client.execute(`PRAGMA table_info(${tableName})`);
  const columns = new Set(rs.rows.map((row) => String(row.name)));
  return requiredColumns.filter((column) => !columns.has(column));
}

export async function waitForTablesPresent(
  client: SeedClient,
  requiredTables: readonly string[],
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const placeholders = requiredTables.map(() => "?").join(", ");
  for (;;) {
    try {
      const rs = await client.execute({
        sql: `SELECT name FROM sqlite_master
              WHERE type = 'table' AND name IN (${placeholders})`,
        args: [...requiredTables],
      });
      if (rs.rows.length === requiredTables.length) {
        return;
      }
      if (Date.now() > deadline) {
        const found =
          rs.rows.map((row) => String(row.name)).join(", ") || "none";
        throw new Error(
          `required tables (${requiredTables.join(", ")}) did not appear within ${timeoutMs}ms (found: ${found})`
        );
      }
    } catch (error) {
      if (!isSqliteBusyError(error) || Date.now() > deadline) {
        throw error;
      }
    }
    await sleep(SEED_SCHEMA_POLL_INTERVAL_MS);
  }
}

export async function waitForColumnsPresent(
  client: SeedClient,
  table: string,
  requiredColumns: readonly string[],
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let missing: string[] = [...requiredColumns];
    try {
      missing = await getMissingColumns(client, table, requiredColumns);
      if (missing.length === 0) {
        return;
      }
    } catch (error) {
      if (!isSqliteBusyError(error) || Date.now() > deadline) {
        throw error;
      }
    }
    if (Date.now() > deadline) {
      throw new Error(
        `${table} columns (${missing.join(", ")}) did not appear within ${timeoutMs}ms`
      );
    }
    await sleep(SEED_SCHEMA_POLL_INTERVAL_MS);
  }
}

export async function waitForMigrationsApplied(
  client: SeedClient,
  timeoutMs: number
): Promise<void> {
  const expected = MIGRATIONS.map((migration) => migration.name);
  const deadline = Date.now() + timeoutMs;
  let missing: string[] = [...expected];
  for (;;) {
    try {
      const rs = await client.execute(
        `SELECT name FROM "${MIGRATION_TRACKING_TABLE}"`
      );
      const applied = new Set(rs.rows.map((row) => String(row.name)));
      missing = expected.filter((name) => !applied.has(name));
      if (missing.length === 0) {
        return;
      }
    } catch (error) {
      if (!(isSqliteBusyError(error) || isMissingTableError(error))) {
        throw error;
      }
    }
    if (Date.now() > deadline) {
      throw new Error(
        `the desktop store was not fully migrated within ${timeoutMs}ms — ${missing.length} of ${expected.length} migration(s) unapplied (first missing: ${missing[0] ?? "none"})`
      );
    }
    await sleep(SEED_SCHEMA_POLL_INTERVAL_MS);
  }
}

function isMissingTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(SQLITE_MISSING_TABLE_MESSAGE);
}
