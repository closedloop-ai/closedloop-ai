import { randomBytes } from "node:crypto";
import { type FileHandle, mkdtemp, open, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TranscriptWorkingMemory } from "@repo/lib/security/transcript-redaction-matcher";
import {
  ENVELOPE_KEY_BYTES,
  openWithKey,
  SEALED_ENVELOPE_OVERHEAD,
  sealWithKey,
} from "../util/keyed-cipher-envelope.js";

export async function createTranscriptRedactionScratch(
  root = tmpdir(),
  memory?: TranscriptWorkingMemory
): Promise<TranscriptScratchArena> {
  const key = randomBytes(ENVELOPE_KEY_BYTES);
  const directory = await mkdtemp(join(root, scratchPrefix(process.pid)));
  const openFiles = new Set<EncryptedScratchFile>();
  let sequence = 0;

  return {
    async openFile() {
      const id = sequence++;
      const path = join(directory, String(id));
      const release = memory?.hold(6 * SEALED_BLOCK_BYTES);
      let handle: FileHandle;
      try {
        handle = await open(path, "wx+", 0o600);
      } catch (error) {
        release?.();
        throw error;
      }
      const file = new EncryptedScratchFile(handle, key, id, async () => {
        openFiles.delete(file);
        try {
          await rm(path, { force: true });
        } finally {
          release?.();
        }
      });
      openFiles.add(file);
      return file;
    },
    async dispose() {
      try {
        const results = await Promise.allSettled(
          [...openFiles].map((file) => file.dispose())
        );
        await rm(directory, { force: true, recursive: true });
        const failed = results.find((result) => result.status === "rejected");
        if (failed) {
          throw failed.reason;
        }
      } finally {
        key.fill(0);
      }
    },
  };
}

export async function sweepTranscriptRedactionScratch(
  root = tmpdir(),
  isAlive = processIsAlive
): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const match = SCRATCH_DIRECTORY.exec(entry.name);
    if (entry.isDirectory() && match && !isAlive(Number(match[1]))) {
      await rm(join(root, entry.name), { force: true, recursive: true });
    }
  }
}

export type TranscriptScratchArena = {
  openFile: () => Promise<EncryptedScratchFile>;
  dispose: () => Promise<void>;
};

const SCRATCH_DIRECTORY =
  /^closedloop-transcript-redaction-([1-9][0-9]*)-[A-Za-z0-9]{6}$/;
const BLOCK_BYTES = 64 * 1024;
const SEALED_BLOCK_BYTES = BLOCK_BYTES + SEALED_ENVELOPE_OVERHEAD;

class EncryptedScratchFile {
  private readonly pending = Buffer.alloc(BLOCK_BYTES);
  private pendingLength = 0;
  private blockCount = 0;
  private total = 0;
  private readOnly = false;
  private disposed = false;
  private cachedBlock: { index: number; bytes: Buffer } | undefined;
  private readonly handle: FileHandle;
  private readonly key: Buffer;
  private readonly id: number;
  private readonly unlink: () => Promise<void>;

  constructor(
    handle: FileHandle,
    key: Buffer,
    id: number,
    unlink: () => Promise<void>
  ) {
    this.handle = handle;
    this.key = key;
    this.id = id;
    this.unlink = unlink;
  }

  async append(bytes: Uint8Array): Promise<void> {
    if (this.readOnly) {
      throw new Error("Transcript scratch is sealed");
    }
    let offset = 0;
    while (offset < bytes.length) {
      const count = Math.min(
        bytes.length - offset,
        this.pending.length - this.pendingLength
      );
      this.pending.set(
        bytes.subarray(offset, offset + count),
        this.pendingLength
      );
      this.pendingLength += count;
      offset += count;
      if (this.pendingLength === BLOCK_BYTES) {
        await this.writeBlock();
      }
    }
    this.total += bytes.length;
  }

  async read(start: number, length: number): Promise<Uint8Array> {
    if (
      !(Number.isSafeInteger(start) && Number.isSafeInteger(length)) ||
      start < 0 ||
      length < 0 ||
      start + length > this.total ||
      length > BLOCK_BYTES
    ) {
      throw new RangeError("Invalid transcript scratch range");
    }
    if (!this.readOnly) {
      this.readOnly = true;
      if (this.pendingLength > 0) {
        await this.writeBlock();
      }
    }
    const bytes = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const at = start + offset;
      const index = Math.floor(at / BLOCK_BYTES);
      const withinBlock = at % BLOCK_BYTES;
      const block = await this.readBlock(index);
      const count = Math.min(length - offset, block.length - withinBlock);
      block.copy(bytes, offset, withinBlock, withinBlock + count);
      offset += count;
    }
    return bytes;
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.pending.fill(0);
    this.cachedBlock?.bytes.fill(0);
    this.cachedBlock = undefined;
    try {
      await this.handle.close();
    } finally {
      await this.unlink();
    }
  }

  private async writeBlock(): Promise<void> {
    const pending = this.pending.subarray(0, this.pendingLength);
    const bytes = sealWithKey(
      this.key,
      pending,
      this.blockIdentity(this.blockCount)
    );
    const position = this.blockCount * SEALED_BLOCK_BYTES;
    let written = 0;
    while (written < bytes.length) {
      const result = await this.handle.write(
        bytes,
        written,
        bytes.length - written,
        position + written
      );
      if (result.bytesWritten === 0) {
        throw new Error("Short transcript scratch write");
      }
      written += result.bytesWritten;
    }
    pending.fill(0);
    this.pendingLength = 0;
    this.blockCount++;
  }

  private async readBlock(index: number): Promise<Buffer> {
    if (this.cachedBlock?.index === index) {
      return this.cachedBlock.bytes;
    }
    const size = Math.min(BLOCK_BYTES, this.total - index * BLOCK_BYTES);
    const bytes = Buffer.alloc(size + SEALED_ENVELOPE_OVERHEAD);
    let read = 0;
    while (read < bytes.length) {
      const result = await this.handle.read(
        bytes,
        read,
        bytes.length - read,
        index * SEALED_BLOCK_BYTES + read
      );
      if (result.bytesRead === 0) {
        throw new Error("Short transcript scratch read");
      }
      read += result.bytesRead;
    }
    const decoded = openWithKey(this.key, bytes, this.blockIdentity(index));
    this.cachedBlock?.bytes.fill(0);
    this.cachedBlock = { index, bytes: decoded };
    return decoded;
  }

  private blockIdentity(index: number): Buffer {
    const identity = Buffer.alloc(16);
    identity.writeBigUInt64LE(BigInt(this.id), 0);
    identity.writeBigUInt64LE(BigInt(index), 8);
    return identity;
  }
}

function scratchPrefix(pid: number): string {
  return `closedloop-transcript-redaction-${pid}-`;
}

function processIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid > 2_147_483_647) {
    return true;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && Reflect.get(error, "code") === "ESRCH");
  }
}
