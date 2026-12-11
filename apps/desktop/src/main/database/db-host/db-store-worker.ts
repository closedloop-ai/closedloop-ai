import { parentPort } from "node:worker_threads";
import type { DbHostError } from "./db-host-protocol.js";
import type * as ResultCodec from "./db-host-result-codec.js";
import type { DbStoreHost } from "./db-store-host.js";
import {
  type DbStoreRequest,
  DbStoreRequestKind,
  type DbStoreResponse,
  DbStoreResponseKind,
  isDbStoreRequest,
} from "./db-store-protocol.js";
import type * as StoreReadCancellation from "./store-read-cancellation.js";

let host: DbStoreHost | null = null;

let cancellationModule: typeof StoreReadCancellation | null = null;

async function loadCancellation(): Promise<
  typeof StoreReadCancellation | null
> {
  if (cancellationModule) {
    return cancellationModule;
  }
  try {
    cancellationModule = await import("./store-read-cancellation.js");
    return cancellationModule;
  } catch {
    return null;
  }
}

let resultCodecModule: typeof ResultCodec | null = null;
let resultCodecLoadFailed = false;

async function loadResultCodec(): Promise<typeof ResultCodec | null> {
  if (resultCodecModule || resultCodecLoadFailed) {
    return resultCodecModule;
  }
  try {
    resultCodecModule = await import("./db-host-result-codec.js");
    return resultCodecModule;
  } catch (error) {
    resultCodecLoadFailed = true;
    post({
      kind: DbStoreResponseKind.Log,
      message: `db-host result codec failed to load; results cross as plain values: ${(await serializeStoreError(error)).message}`,
    });
    return null;
  }
}

function post(message: DbStoreResponse, transfer?: ArrayBuffer[]): void {
  parentPort?.postMessage(message, transfer);
}

function flattenBootstrapError(error: unknown): DbHostError {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack, name: error.name };
  }
  return { message: String(error) };
}

async function serializeStoreError(error: unknown): Promise<DbHostError> {
  try {
    const { serializeDbHostError } = await import("./db-host-protocol.js");
    return serializeDbHostError(error);
  } catch {
    return flattenBootstrapError(error);
  }
}

async function handleOpen(request: DbStoreRequest): Promise<void> {
  if (request.kind !== DbStoreRequestKind.Open) {
    return;
  }
  try {
    const { createDbStoreHost } = await import("./db-store-host.js");
    host = createDbStoreHost({ post });
    await host.open(request.options);
    post({ kind: DbStoreResponseKind.Opened });
  } catch (error) {
    host = null;
    post({
      kind: DbStoreResponseKind.Opened,
      error: await serializeStoreError(error),
    });
  }
}

async function handleExecute(request: DbStoreRequest): Promise<void> {
  if (request.kind !== DbStoreRequestKind.Execute) {
    return;
  }
  const active = host;
  try {
    if (!active) {
      throw new Error("db-host not initialized");
    }
    const cancellation =
      request.cancellationToken === undefined ? null : await loadCancellation();
    const value = await (cancellation
      ? cancellation.runStoreReadUnderCancellation(
          request.cancellationToken,
          () => active.execute(request.op, request.args)
        )
      : active.execute(request.op, request.args));
    const codec = await loadResultCodec();
    active.publishMemorySample();
    if (codec) {
      codec.postEncodedStoreResult(post, request.id, value);
      return;
    }
    post({
      kind: DbStoreResponseKind.Result,
      id: request.id,
      ok: true,
      value,
    });
  } catch (error) {
    post({
      kind: DbStoreResponseKind.Result,
      id: request.id,
      ok: false,
      error: await serializeStoreError(error),
    });
  }
}

async function handleClose(): Promise<void> {
  try {
    await host?.close();
  } catch {}
  host = null;
  post({ kind: DbStoreResponseKind.Closed });
}

async function handleRequest(request: DbStoreRequest): Promise<void> {
  switch (request.kind) {
    case DbStoreRequestKind.Open:
      await handleOpen(request);
      return;
    case DbStoreRequestKind.Execute:
      await handleExecute(request);
      return;
    case DbStoreRequestKind.SetIdentity:
      host?.setIdentity(request.identity);
      return;
    case DbStoreRequestKind.CancelRead: {
      const cancellation = await loadCancellation();
      cancellation?.markStoreReadCancelled(request.token);
      return;
    }
    case DbStoreRequestKind.Close:
      await handleClose();
      return;
    default:
      return;
  }
}

parentPort?.on("message", (message: unknown) => {
  if (!isDbStoreRequest(message)) {
    return;
  }
  handleRequest(message).catch(async (error: unknown) => {
    post({
      kind: DbStoreResponseKind.Log,
      message: (await serializeStoreError(error)).message,
    });
  });
});
