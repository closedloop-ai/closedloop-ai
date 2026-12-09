import { createReadStream } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";

export type WindowChecksums = {
  sha256Hex: string;
  crc64NvmeBase64: string;
  byteLength: number;
};

const NEWLINE = 0x0a;
const BACKSCAN_BLOCK_BYTES = 64 * 1024;

export function openBoundedReadStream(
  path: string,
  start: number,
  end: number
): Readable {
  if (end <= start) {
    return Readable.from([]);
  }
  return createReadStream(path, { start, end: end - 1 });
}

export async function findOpenFileNewlineBoundary(
  handle: FileHandle,
  end: number,
  signal?: AbortSignal
): Promise<number> {
  const buffer = Buffer.allocUnsafe(BACKSCAN_BLOCK_BYTES);
  let pos = end;
  while (pos > 0) {
    signal?.throwIfAborted();
    const count = Math.min(buffer.length, pos);
    const start = pos - count;
    let read = 0;
    while (read < count) {
      const { bytesRead } = await handle.read(
        buffer,
        read,
        count - read,
        start + read
      );
      if (bytesRead === 0) {
        throw new Error("Short transcript source boundary read");
      }
      read += bytesRead;
    }
    for (let index = count - 1; index >= 0; index--) {
      if (buffer[index] === NEWLINE) {
        return start + index + 1;
      }
    }
    pos = start;
  }
  return 0;
}
