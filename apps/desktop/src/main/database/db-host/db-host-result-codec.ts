import { deserialize, serialize } from "node:v8";
import {
  DbStoreResponseKind,
  type DbStoreResultResponse,
} from "./db-store-protocol.js";

export const DB_HOST_RESULT_PAGE_BYTES = 256 * 1024;

export const DB_HOST_RESULT_ABANDON_OFFSET = -1;

export class EncodedDbHostResult {
  readonly bytes: ArrayBuffer;

  constructor(bytes: ArrayBuffer) {
    this.bytes = bytes;
  }
}

export function encodeDbHostResult(value: unknown): ArrayBuffer {
  const bytes = serialize(value);
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  return new Uint8Array(bytes).buffer;
}

export function decodeDbHostResult(bytes: Uint8Array): unknown {
  return deserialize(bytes);
}

export function dbHostResultPage(
  bytes: ArrayBuffer,
  offset: number
): ArrayBuffer {
  return bytes.slice(offset, offset + DB_HOST_RESULT_PAGE_BYTES);
}

export function postEncodedStoreResult(
  post: (message: DbStoreResultResponse, transfer: ArrayBuffer[]) => void,
  id: number,
  value: unknown
): void {
  const encoded = encodeDbHostResult(value);
  post({ kind: DbStoreResponseKind.Result, id, ok: true, encoded }, [encoded]);
}
