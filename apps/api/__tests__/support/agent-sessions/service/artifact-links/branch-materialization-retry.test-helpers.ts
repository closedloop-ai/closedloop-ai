import type { TransactionClient } from "@repo/database";

export type SqlLike = {
  sql: string;
  values: unknown[];
};

export function findQuery(
  mock: { mock: { calls: unknown[][] } },
  marker: string
): SqlLike | undefined {
  return mock.mock.calls
    .map((call) => call[0] as SqlLike)
    .find((query) => query.sql.includes(marker));
}

export function findAllQueries(
  mock: { mock: { calls: unknown[][] } },
  marker: string
): SqlLike[] {
  return mock.mock.calls
    .map((call) => call[0] as SqlLike)
    .filter((query) => query.sql.includes(marker));
}

export function parseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function asRetryTx(tx: unknown): TransactionClient {
  return tx as unknown as TransactionClient;
}
