import { parentPort } from "node:worker_threads";
import { collectTranscriptByteInventory } from "./transcript-byte-inventory.js";
import type { TranscriptByteInventory } from "./transcript-byte-inventory-types.js";

export type TranscriptInventoryWorkerRequest = {
  stateDir: string;
};

export type TranscriptInventoryWorkerResponse =
  | { ok: true; inventory: TranscriptByteInventory }
  | { ok: false; error: string };

parentPort?.on("message", (raw: unknown) => {
  const port = parentPort;
  if (!port) {
    return;
  }
  try {
    const request = raw as TranscriptInventoryWorkerRequest;
    const inventory = collectTranscriptByteInventory(request.stateDir);
    port.postMessage({
      ok: true,
      inventory,
    } satisfies TranscriptInventoryWorkerResponse);
  } catch (error) {
    port.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    } satisfies TranscriptInventoryWorkerResponse);
  }
});
