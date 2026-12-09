import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";
import { z } from "zod";
import { LineFramer } from "./line-framer.ts";

export async function* rawLines(
  path: string,
  byteLimit?: number,
  observe?: (extent: CaptureExtent) => void
): AsyncGenerator<string> {
  if (byteLimit === 0) {
    observe?.({ consumedBytes: 0, unreadBytes: 0 });
    return;
  }
  const file = createReadStream(path, {
    end: byteLimit === undefined ? undefined : byteLimit - 1,
  });
  if (!path.endsWith(".zst")) {
    yield* splitLines(file, observe);
    requireCapturedBytes(file.bytesRead, byteLimit, observe);
    return;
  }
  const unzip = createZstdDecompress();
  const completion = pipeline(file, unzip).catch((error: unknown) => error);
  try {
    yield* splitLines(unzip, observe);
    const error = await completion;
    if (error) {
      throw error;
    }
    requireCapturedBytes(file.bytesRead, byteLimit, observe);
  } finally {
    unzip.destroy();
    await completion;
  }
}

async function* splitLines(
  input: AsyncIterable<Buffer>,
  observe?: (extent: CaptureExtent) => void
): AsyncGenerator<string> {
  const framer = new LineFramer();
  let bytes = 0;
  let lastCompleteLine = 0;
  try {
    for await (const chunk of input) {
      if (observe) {
        const end = chunk.lastIndexOf(10);
        if (end >= 0) {
          lastCompleteLine = bytes + end + 1;
        }
        bytes += chunk.length;
      }
      yield* framer.append(chunk);
    }
    const tail = framer.flush();
    if (tail && (!observe || isCompleteRecord(tail))) {
      lastCompleteLine = bytes;
      yield tail;
    }
  } finally {
    observe?.({
      consumedBytes: lastCompleteLine,
      unreadBytes: bytes - lastCompleteLine,
    });
  }
}

export type CaptureExtent = { consumedBytes: number; unreadBytes: number };

function requireCapturedBytes(
  read: number,
  expected: number | undefined,
  observe: ((extent: CaptureExtent) => void) | undefined
): void {
  if (observe && expected !== undefined && read !== expected) {
    throw new Error("Attribution source changed while reading");
  }
}

function isCompleteRecord(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return z.looseObject({}).safeParse(value).success;
  } catch {
    return false;
  }
}
