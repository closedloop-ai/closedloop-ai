import { vi } from "vitest";
import type { DocumentStorage } from "../../storage/document-storage";
import { inMemoryDocumentStorage } from "../../test-support/memory-storage";

export function memoryStorage(seed: Iterable<[string, Uint8Array]> = []): {
  storage: DocumentStorage;
  rows: Map<string, Uint8Array>;
  deleted: Set<string>;
} {
  const memory = inMemoryDocumentStorage(seed);
  return {
    ...memory,
    storage: { ...memory.storage, store: vi.fn(memory.storage.store) },
  };
}
