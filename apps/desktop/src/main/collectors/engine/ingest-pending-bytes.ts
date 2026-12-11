type PendingByteEntry = number | null;

export type PendingByteLedger = {
  begin: (key: string, pendingBytes: number | null) => void;
  consume: (key: string, bytes: number) => void;
  remaining: (
    harnesses: readonly string[],
    scanning: ReadonlySet<string>
  ) => number | null;
  clear: () => void;
};

export function isMeasurableByteCount(
  value: number | null | undefined
): value is number {
  return (
    value !== null &&
    value !== undefined &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

export function createPendingByteLedger(): PendingByteLedger {
  const entries = new Map<string, PendingByteEntry>();

  const begin = (key: string, pendingBytes: number | null): void => {
    entries.set(key, isMeasurableByteCount(pendingBytes) ? pendingBytes : null);
  };

  const consume = (key: string, bytes: number): void => {
    const entry = entries.get(key);
    if (entry === undefined || entry === null) {
      return;
    }
    if (!isMeasurableByteCount(bytes)) {
      return;
    }
    entries.set(key, Math.max(0, entry - bytes));
  };

  const remaining = (
    harnesses: readonly string[],
    scanning: ReadonlySet<string>
  ): number | null => {
    let total = 0;
    let measured = false;
    for (const key of harnesses) {
      if (scanning.has(key)) {
        return null;
      }
      const entry = entries.get(key);
      if (entry === undefined) {
        continue;
      }
      if (entry === null) {
        return null;
      }
      measured = true;
      total += entry;
    }
    return measured ? total : null;
  };

  return {
    begin,
    consume,
    remaining,
    clear: () => entries.clear(),
  };
}
