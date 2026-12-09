import { gzipSync } from "node:zlib";
import { SyncPayloadEncoding } from "@repo/api/src/types/agent-session";

export function gzipJson(value: unknown): Buffer<ArrayBuffer> {
  return gzipSync(Buffer.from(JSON.stringify(value)));
}

export function gzippedByteLength(value: unknown): number {
  return gzipJson(value).length;
}

export function rawJsonByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

export type SyncPayloadSizer = {
  encoding: SyncPayloadEncoding;
  byteLength: (value: unknown) => number;
  decompressedByteLength: (value: unknown) => number;
};

export const identitySyncPayloadSizer: SyncPayloadSizer = {
  encoding: SyncPayloadEncoding.Identity,
  byteLength: rawJsonByteLength,
  decompressedByteLength: rawJsonByteLength,
};

export const gzipSyncPayloadSizer: SyncPayloadSizer = {
  encoding: SyncPayloadEncoding.Gzip,
  byteLength: gzippedByteLength,
  decompressedByteLength: rawJsonByteLength,
};

export function syncPayloadSizerFor(compress: boolean): SyncPayloadSizer {
  return compress ? gzipSyncPayloadSizer : identitySyncPayloadSizer;
}
