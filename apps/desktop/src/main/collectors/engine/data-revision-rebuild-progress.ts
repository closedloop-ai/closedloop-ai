export type DataRevisionRebuildProgress = {
  processed: number;
  total: number;
};

export function createDataRevisionRebuildProgressReporter(
  pendingByHarness: ReadonlyMap<string, ReadonlySet<string>>,
  report?: (progress: DataRevisionRebuildProgress) => void,
  deferredRemaining: () => number = () => 0
): () => void {
  if (!report) {
    return () => {};
  }
  const total = sumPending(pendingByHarness);
  if (total === 0) {
    return () => {};
  }
  let lastProcessed = -1;
  return () => {
    const remaining = sumPending(pendingByHarness) + deferredRemaining();
    const processed = Math.max(0, total - remaining);
    if (processed === lastProcessed) {
      return;
    }
    lastProcessed = processed;
    report({ processed, total });
  };
}

function sumPending(
  pendingByHarness: ReadonlyMap<string, ReadonlySet<string>>
): number {
  let remaining = 0;
  for (const pending of pendingByHarness.values()) {
    remaining += pending.size;
  }
  return remaining;
}
