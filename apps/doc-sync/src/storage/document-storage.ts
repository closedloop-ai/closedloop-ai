import type pg from "pg";
import {
  deleteDocumentState,
  documentStateExists,
  isDocumentDeletedBounded,
  loadDocumentStateUnlessDeleted,
  markDocumentDeleted,
  saveDocumentState,
} from "./document-state";
import { storeWithRetry } from "./store-with-retry";

export type DocumentStorage = {
  fetch: (documentName: string) => Promise<Uint8Array | null>;
  store: (documentName: string, state: Uint8Array) => Promise<void>;
  exists: (documentName: string) => Promise<boolean>;
  delete: (documentName: string) => Promise<boolean>;
  markDeleted: (documentName: string) => Promise<void>;
  isDeleted: (documentName: string) => Promise<boolean>;
  close: () => Promise<void>;
  ping: () => Promise<void>;
};

export function pgDocumentStorage(
  pool: pg.Pool,
  probePool: pg.Pool = pool
): DocumentStorage {
  return {
    fetch: (documentName) => loadDocumentStateUnlessDeleted(pool, documentName),
    store: (documentName, state) =>
      storeWithRetry(
        () => saveDocumentState(pool, documentName, state),
        documentName
      ),
    exists: (documentName) => documentStateExists(pool, documentName),
    delete: (documentName) => deleteDocumentState(pool, documentName),
    markDeleted: (documentName) => markDocumentDeleted(pool, documentName),
    isDeleted: (documentName) => isDocumentDeletedBounded(pool, documentName),
    close: () =>
      probePool === pool
        ? pool.end()
        : Promise.all([pool.end(), probePool.end()]).then(() => undefined),
    ping: () => probePool.query("SELECT 1").then(() => undefined),
  };
}
