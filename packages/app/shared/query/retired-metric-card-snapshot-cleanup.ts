"use client";

import { useEffect } from "react";

export const RETIRED_METRIC_CARD_SNAPSHOT_STORAGE_PREFIX =
  "closedloop.metric-card-snapshot.";

export function clearRetiredMetricCardSnapshots(storage: Storage): number {
  const keys: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(RETIRED_METRIC_CARD_SNAPSHOT_STORAGE_PREFIX)) {
        keys.push(key);
      }
    }
  } catch {
    return 0;
  }
  let removed = 0;
  for (const key of keys) {
    try {
      storage.removeItem(key);
      removed += 1;
    } catch {}
  }
  return removed;
}

export function useRetiredMetricCardSnapshotCleanup(): void {
  useEffect(() => {
    const storage = globalThis.localStorage;
    if (!storage) {
      return;
    }
    clearRetiredMetricCardSnapshots(storage);
  }, []);
}
