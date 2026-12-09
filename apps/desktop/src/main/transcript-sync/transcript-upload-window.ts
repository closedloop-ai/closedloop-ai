import { createHash } from "node:crypto";
import { createWriteStream, type Stats } from "node:fs";
import { type FileHandle, mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Crc64Nvme } from "@aws-sdk/crc64-nvme";
import { redactJsonlTranscriptByteChunks } from "@repo/lib/security/redacted-jsonl-transcript";
import { createTranscriptWorkingMemory } from "@repo/lib/security/transcript-redaction-stream";
import {
  findOpenFileNewlineBoundary,
  openBoundedReadStream,
  type WindowChecksums,
} from "./transcript-checksums.js";
import {
  createTranscriptRedactionScratch,
  type TranscriptScratchArena,
} from "./transcript-redaction-scratch.js";

export type TranscriptUploadWindow = {
  planEndOffset: number;
  checksums: WindowChecksums;
  openRangeStream: (start: number, end: number) => Readable;
  dispose: () => Promise<void>;
  rawBytesPrepared?: number;
  prefixSha256?: (end: number) => Promise<string>;
};

export class TranscriptPreparationError extends Error {
  constructor(cause: unknown) {
    super("Could not verify the transcript upload window", { cause });
    this.name = "TranscriptPreparationError";
  }
}

export async function prepareRedactedTranscriptUploadWindow(
  sourcePath: string,
  sourceSize: number,
  signal?: AbortSignal,
  onStreaming?: () => void
): Promise<TranscriptUploadWindow> {
  const dir = await mkdtemp(join(tmpdir(), "closedloop-transcript-upload-"));
  const stagedPath = join(dir, "redacted.jsonl");
  const sha = createHash("sha256");
  const crc = new Crc64Nvme();
  let byteLength = 0;
  let scratch: Promise<TranscriptScratchArena> | undefined;
  const memory = createTranscriptWorkingMemory();
  let rawBytesPrepared = 0;

  try {
    const source = await open(sourcePath, "r");
    try {
      const before = await source.stat();
      rawBytesPrepared = await findOpenFileNewlineBoundary(
        source,
        sourceSize,
        signal
      );
      const rawSha = createHash("sha256");
      const rawWindow = readSourceWindow(source, rawBytesPrepared, signal);
      const redactedChunks = checksumRedactedChunks(
        redactJsonlTranscriptByteChunks(
          checksumRedactedChunks(rawWindow, (chunk) => {
            rawSha.update(chunk);
          }),
          {
            memory,
            signal,
            openScratch: async () => {
              if (!scratch) {
                onStreaming?.();
                scratch = createTranscriptRedactionScratch(undefined, memory);
              }
              return (await scratch).openFile();
            },
          }
        ),
        (chunk) => {
          sha.update(chunk);
          crc.update(chunk);
          byteLength += chunk.length;
        }
      );
      await pipeline(
        redactedChunks,
        createWriteStream(stagedPath, { flags: "wx", mode: 0o600 }),
        { signal }
      );
      await verifySource(
        source,
        sourcePath,
        before,
        rawBytesPrepared,
        rawSha.digest("hex"),
        signal
      );
    } finally {
      try {
        await source.close();
      } finally {
        await (await scratch)?.dispose();
      }
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }

  const crcDigest = await crc.digest();
  const checksums = {
    sha256Hex: sha.digest("hex"),
    crc64NvmeBase64: Buffer.from(crcDigest).toString("base64"),
    byteLength,
  };

  const openStagedReads = new Set<Readable>();
  const openStagedRange = (start: number, end: number): Readable => {
    const stream = openBoundedReadStream(stagedPath, start, end);
    openStagedReads.add(stream);
    stream.once("close", () => openStagedReads.delete(stream));
    return stream;
  };

  return {
    planEndOffset: byteLength,
    checksums,
    rawBytesPrepared,
    prefixSha256: (end) => sha256Stream(openStagedRange(0, end)),
    openRangeStream: openStagedRange,
    dispose: async () => {
      try {
        await Promise.all([...openStagedReads].map(closeStagedRead));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

async function* readSourceWindow(
  source: FileHandle,
  end: number,
  signal?: AbortSignal
): AsyncGenerator<Buffer> {
  let at = 0;
  let lastByte: number | undefined;
  while (at < end) {
    signal?.throwIfAborted();
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, end - at));
    const { bytesRead } = await source.read(chunk, 0, chunk.length, at);
    if (bytesRead === 0) {
      throw new Error("Short transcript source read");
    }
    at += bytesRead;
    lastByte = chunk[bytesRead - 1];
    yield chunk.subarray(0, bytesRead);
  }
  if (end > 0 && lastByte !== 0x0a) {
    throw new Error("Transcript source boundary changed");
  }
}

async function verifySource(
  source: FileHandle,
  path: string,
  before: Stats,
  end: number,
  expectedHash: string,
  signal?: AbortSignal
): Promise<void> {
  const current = await stat(path);
  if (
    current.ino !== before.ino ||
    current.dev !== before.dev ||
    current.size < end
  ) {
    throw new Error("Transcript source changed during redaction");
  }
  if (
    (current.ctimeMs !== before.ctimeMs ||
      current.mtimeMs !== before.mtimeMs) &&
    (await sha256Stream(readSourceWindow(source, end, signal))) !== expectedHash
  ) {
    throw new Error("Transcript source prefix changed during redaction");
  }
}

async function sha256Stream(
  chunks: AsyncIterable<Uint8Array>
): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of chunks) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

async function* checksumRedactedChunks(
  chunks: AsyncIterable<Uint8Array>,
  onChunk: (chunk: Buffer) => void
): AsyncGenerator<Buffer> {
  for await (const chunk of chunks) {
    const buffer = Buffer.from(chunk);
    onChunk(buffer);
    yield buffer;
  }
}

function closeStagedRead(stream: Readable): Promise<void> {
  return new Promise((resolve) => {
    stream.on("error", () => undefined);
    stream.once("close", () => resolve());
    stream.destroy();
  });
}
