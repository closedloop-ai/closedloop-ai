import type { TransactionClient } from "@repo/database";

export const MOCK_TRANSACTION_CLIENT = {
  __brand: "mock-transaction-client",
} as unknown as TransactionClient;

export function mockWithDb() {
  const run = <T>(fn: (client: TransactionClient) => T): T =>
    fn(MOCK_TRANSACTION_CLIENT);
  return Object.assign(run, { tx: run });
}
