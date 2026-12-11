import type {
  BatchResumeCursorStore,
  PersistedBatchResumeCursors,
} from "../../src/main/collectors/engine/collector-manager-batch-resume.js";
import {
  createIngestBatchResumeCursorStore,
  INGEST_BATCH_RESUME_CURSOR_WRITE_OP,
  ingestBatchResumeCursorWriteArgsSchema,
  writeIngestBatchResumeCursor,
} from "../../src/main/database/ingest-batch-resume-cursor-store.js";
import type { DesktopPrisma } from "../../src/main/database/prisma-client.js";

export type BatchResumeCursorMedium = {
  payload: PersistedBatchResumeCursors | null;
  readError: Error | null;
  writeError: Error | null;
  port: BatchResumeCursorStore;
};

export function batchResumeCursorMedium(): BatchResumeCursorMedium {
  const medium: BatchResumeCursorMedium = {
    payload: null,
    readError: null,
    writeError: null,
    port: {
      byteLength: () => {
        if (medium.readError) {
          return Promise.reject(medium.readError);
        }
        return Promise.resolve(
          medium.payload === null
            ? null
            : Buffer.byteLength(medium.payload.cursors, "utf8")
        );
      },
      read: () => {
        if (medium.readError) {
          return Promise.reject(medium.readError);
        }
        return Promise.resolve(medium.payload);
      },
      write: (payload) => {
        if (medium.writeError) {
          return Promise.reject(medium.writeError);
        }
        medium.payload = payload;
        return Promise.resolve();
      },
    },
  };
  return medium;
}

export function sqliteBatchResumeCursorStore(
  prisma: DesktopPrisma
): BatchResumeCursorStore {
  return createIngestBatchResumeCursorStore({
    prisma,
    invokeStoreOp: (name, args = []) =>
      runIngestBatchResumeCursorStoreOp(prisma, name, args),
  });
}

export function runIngestBatchResumeCursorStoreOp(
  prisma: DesktopPrisma,
  name: string,
  args: unknown[]
): Promise<null> {
  if (name !== INGEST_BATCH_RESUME_CURSOR_WRITE_OP) {
    throw new Error(`unexpected store op: ${name}`);
  }
  const [payload] = ingestBatchResumeCursorWriteArgsSchema.parse(args);
  return writeIngestBatchResumeCursor(prisma, payload).then(() => null);
}
