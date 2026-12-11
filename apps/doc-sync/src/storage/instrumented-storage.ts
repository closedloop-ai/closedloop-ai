import {
  DocSyncCount,
  DocSyncHistogram,
  emitDocSyncMetric,
} from "../telemetry/metrics";
import type { DocumentStorage } from "./document-storage";

export function instrumentedStorage(
  storage: DocumentStorage,
  now: () => number = () => performance.now()
): DocumentStorage {
  return {
    ...storage,
    store: async (documentName, state) => {
      const startedAt = now();
      try {
        await storage.store(documentName, state);
      } catch (error) {
        emitDocSyncMetric({ metric: DocSyncCount.StoreFailures, count: 1 });
        throw error;
      }
      emitDocSyncMetric({
        metric: DocSyncHistogram.StoreDurationMs,
        value: now() - startedAt,
      });
    },
  };
}
