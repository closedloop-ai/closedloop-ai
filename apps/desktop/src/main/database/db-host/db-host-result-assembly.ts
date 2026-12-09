import { rebuildError } from "./db-host-error-rebuild.js";
import {
  DbHostResponseKind,
  type DbHostResultPageResponse,
  type DbHostResultResponse,
} from "./db-host-protocol.js";
import {
  DB_HOST_RESULT_ABANDON_OFFSET,
  decodeDbHostResult,
} from "./db-host-result-codec.js";

export type DbHostPending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  partial?: { bytes: Uint8Array; received: number };
};

const INCOMPLETE = Symbol("incomplete");

export function settleDbHostResult(
  message: DbHostResultResponse | DbHostResultPageResponse,
  pending: Map<number, DbHostPending>,
  pull: (id: number, offset: number) => void
): void {
  const entry = pending.get(message.id);
  if (!entry) {
    return;
  }
  if (message.kind === DbHostResponseKind.Result && !message.ok) {
    pending.delete(message.id);
    entry.reject(rebuildError(message));
    return;
  }
  if (
    message.kind === DbHostResponseKind.Result &&
    message.encoded === undefined
  ) {
    pending.delete(message.id);
    entry.resolve(message.value);
    return;
  }
  const assembled = appendPage(entry, message);
  if (assembled === INCOMPLETE && entry.partial) {
    pull(message.id, entry.partial.received);
    return;
  }
  pending.delete(message.id);
  if (!(assembled instanceof Uint8Array)) {
    if (
      message.kind === DbHostResponseKind.ResultPage ||
      message.encodedByteLength !== undefined
    ) {
      pull(message.id, DB_HOST_RESULT_ABANDON_OFFSET);
    }
    entry.reject(new Error(`db-host result ${message.id} arrived malformed`));
    return;
  }
  let value: unknown;
  try {
    value = decodeDbHostResult(assembled);
  } catch (error) {
    entry.reject(error instanceof Error ? error : new Error(String(error)));
    return;
  }
  entry.resolve(value);
}

function appendPage(
  entry: DbHostPending,
  message: DbHostResultResponse | DbHostResultPageResponse
): Uint8Array | typeof INCOMPLETE | null {
  const page = asBytes(message.encoded);
  if (!page) {
    return null;
  }
  if (message.kind === DbHostResponseKind.Result) {
    const total = message.encodedByteLength ?? page.byteLength;
    if (!Number.isSafeInteger(total) || total < page.byteLength) {
      return null;
    }
    if (total === page.byteLength) {
      return page;
    }
    try {
      entry.partial = { bytes: new Uint8Array(total), received: 0 };
    } catch {
      return null;
    }
  }
  const partial = entry.partial;
  const offset =
    message.kind === DbHostResponseKind.ResultPage ? message.offset : 0;
  if (
    !partial ||
    page.byteLength === 0 ||
    offset !== partial.received ||
    offset + page.byteLength > partial.bytes.byteLength
  ) {
    return null;
  }
  partial.bytes.set(page, offset);
  partial.received += page.byteLength;
  return partial.received === partial.bytes.byteLength
    ? partial.bytes
    : INCOMPLETE;
}

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}
