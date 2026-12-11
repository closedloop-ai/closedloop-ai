import { open } from "node:fs/promises";
import {
  OpencodeMaterializedRecordKind,
  parseOpencodeMaterializedLine,
} from "@repo/lib/harness/opencode/opencode-materialized-record";

const MAX_HEADER_BYTES = 16 * 1024 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a;

export type MaterializedSessionInstants = {
  startedAtMs: number | null;
  lastAtMs: number | null;
};

export async function readMaterializedSessionInstants(
  filePath: string
): Promise<MaterializedSessionInstants | null> {
  const line = await readFirstLine(filePath);
  const record = line === null ? null : parseOpencodeMaterializedLine(line);
  if (record?.t !== OpencodeMaterializedRecordKind.Session) {
    return null;
  }
  const startedAtMs = instantMs(record.startedAt);
  return {
    startedAtMs,
    lastAtMs: instantMs(record.endedAt) ?? startedAtMs,
  };
}

async function readFirstLine(filePath: string): Promise<string | null> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(filePath, "r");
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < MAX_HEADER_BYTES) {
      const chunk = Buffer.alloc(READ_CHUNK_BYTES);
      const { bytesRead } = await handle.read(
        chunk,
        0,
        READ_CHUNK_BYTES,
        total
      );
      if (bytesRead === 0) {
        return null;
      }
      const end = chunk.subarray(0, bytesRead).indexOf(NEWLINE);
      if (end !== -1) {
        chunks.push(chunk.subarray(0, end));
        return Buffer.concat(chunks).toString("utf8");
      }
      chunks.push(chunk.subarray(0, bytesRead));
      total += bytesRead;
    }
    return null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

function instantMs(instant: string | null): number | null {
  const parsed = instant ? Date.parse(instant) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}
