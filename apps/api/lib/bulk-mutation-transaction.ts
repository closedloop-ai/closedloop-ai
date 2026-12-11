import "server-only";

export function newBulkTransactionId(): string {
  return crypto.randomUUID();
}

export function withBulkTransaction<T extends object>(
  detail: T,
  transactionId: string
): T & { transactionId: string } {
  return { ...detail, transactionId };
}

export function withUndoneBulkTransaction<T extends object>(
  detail: T,
  undoOfTransactionId: string | undefined
): T {
  if (undoOfTransactionId === undefined) {
    return detail;
  }
  return { ...detail, undoOfTransactionId };
}
