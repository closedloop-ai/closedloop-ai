import { getPrismaRawQuerySqlState } from "@/lib/db-utils";
import { withMigratorClient } from "./migrator-connection";

const DropContentionSqlState = {
  LockNotAvailable: "55P03",
  QueryCanceled: "57014",
} as const;

const DROP_LOCK_TIMEOUT_MS = 5000;
const DROP_STATEMENT_TIMEOUT_MS = 30_000;

export async function executeDrop(schemaName: string): Promise<void> {
  if (!schemaName.startsWith("preview_")) {
    throw new Error(
      `Safety guard: refusing to drop non-preview schema "${schemaName}"`
    );
  }
  await withMigratorClient(async (client) => {
    await client.query("BEGIN");
    await client.query(`SET LOCAL lock_timeout = '${DROP_LOCK_TIMEOUT_MS}ms'`);
    await client.query(
      `SET LOCAL statement_timeout = '${DROP_STATEMENT_TIMEOUT_MS}ms'`
    );
    await client.query(
      `DROP SCHEMA IF EXISTS "${schemaName.replace(/"/g, '""')}" CASCADE`
    );
    await client.query("COMMIT");
  });
}

export function isDropContentionError(err: unknown): boolean {
  const sqlState = getPrismaRawQuerySqlState(err);
  return (
    sqlState === DropContentionSqlState.LockNotAvailable ||
    sqlState === DropContentionSqlState.QueryCanceled
  );
}
