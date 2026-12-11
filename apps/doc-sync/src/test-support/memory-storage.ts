import type { DocumentStorage } from "../storage/document-storage";

export function inMemoryDocumentStorage(
  seed: Iterable<[string, Uint8Array]> = []
): {
  storage: DocumentStorage;
  rows: Map<string, Uint8Array>;
  deleted: Set<string>;
} {
  const rows = new Map(seed);
  const deleted = new Set<string>();
  const storage: DocumentStorage = {
    fetch: (name) =>
      Promise.resolve(deleted.has(name) ? null : (rows.get(name) ?? null)),
    store: (name, state) => {
      if (!deleted.has(name)) {
        rows.set(name, state);
      }
      return Promise.resolve();
    },
    exists: (name) => Promise.resolve(rows.has(name)),
    delete: (name) => Promise.resolve(rows.delete(name)),
    markDeleted: (name) => {
      deleted.add(name);
      return Promise.resolve();
    },
    isDeleted: (name) => Promise.resolve(deleted.has(name)),
    close: () => Promise.resolve(),
    ping: () => Promise.resolve(),
  };
  return { storage, rows, deleted };
}
