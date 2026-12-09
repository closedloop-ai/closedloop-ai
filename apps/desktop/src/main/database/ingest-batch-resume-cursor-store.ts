import { z } from "zod";
import type {
  BatchResumeCursorStore,
  PersistedBatchResumeCursors,
} from "../collectors/engine/collector-manager-batch-resume.js";
import type { DbHostPrisma, DesktopPrisma } from "./prisma-client.js";
import { WriteQueueClass } from "./write-queue.js";

const INGEST_BATCH_RESUME_CURSOR_ID = "batch-resume";

export const INGEST_BATCH_RESUME_CURSOR_WRITE_OP =
  "ingestBatchResumeCursor.write";

export const ingestBatchResumeCursorWriteArgsSchema = z.tuple([
  z.object({
    version: z.number().int(),
    cursors: z.string(),
  }),
]);

const CURSOR_BYTE_LENGTH_SQL =
  'SELECT length(CAST("cursors" AS BLOB)) AS bytes FROM "ingest_batch_resume_cursor" WHERE "id" = ?';

export type IngestBatchResumeCursorStoreDeps = {
  prisma: DbHostPrisma;
  invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
};

export function createIngestBatchResumeCursorStore(
  deps: IngestBatchResumeCursorStoreDeps
): BatchResumeCursorStore {
  return {
    byteLength: () => readCursorByteLength(deps.prisma),
    read: () => readIngestBatchResumeCursor(deps.prisma),
    write: async (payload) => {
      await deps.invokeStoreOp(INGEST_BATCH_RESUME_CURSOR_WRITE_OP, [payload]);
    },
  };
}

async function readCursorByteLength(
  prisma: DbHostPrisma
): Promise<number | null> {
  const rows = await prisma.client.$queryRawUnsafe<
    { bytes: number | bigint }[]
  >(CURSOR_BYTE_LENGTH_SQL, INGEST_BATCH_RESUME_CURSOR_ID);
  const bytes = rows.at(0)?.bytes;
  return bytes === undefined ? null : Number(bytes);
}

async function readIngestBatchResumeCursor(
  prisma: DbHostPrisma
): Promise<PersistedBatchResumeCursors | null> {
  const row = await prisma.client.ingestBatchResumeCursor.findUnique({
    where: { id: INGEST_BATCH_RESUME_CURSOR_ID },
    select: { version: true, cursors: true },
  });
  return row === null ? null : { version: row.version, cursors: row.cursors };
}

export async function writeIngestBatchResumeCursor(
  prisma: DesktopPrisma,
  payload: PersistedBatchResumeCursors
): Promise<void> {
  await prisma.write(
    (client) =>
      client.ingestBatchResumeCursor.upsert({
        where: { id: INGEST_BATCH_RESUME_CURSOR_ID },
        create: {
          id: INGEST_BATCH_RESUME_CURSOR_ID,
          version: payload.version,
          cursors: payload.cursors,
        },
        update: { version: payload.version, cursors: payload.cursors },
      }),
    undefined,
    { class: WriteQueueClass.Bulk }
  );
}
