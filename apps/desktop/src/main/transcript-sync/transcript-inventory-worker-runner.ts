import { Worker } from "node:worker_threads";
import { isTranscriptByteInventory } from "./transcript-byte-inventory-parse.js";
import type { TranscriptByteInventory } from "./transcript-byte-inventory-types.js";
import type { TranscriptInventoryWorkerRequest } from "./transcript-inventory-worker.js";

export const TRANSCRIPT_INVENTORY_SWEEP_TIMEOUT_MS = 30_000;

export type TranscriptInventoryWorkerFork = () => Worker;

export type TranscriptInventorySweepOptions = {
  forkWorker?: TranscriptInventoryWorkerFork;
  onMalformedReply?: () => void;
};

function forkInventoryWorker(): Worker {
  return new Worker(
    new URL("./transcript-inventory-worker.js", import.meta.url)
  );
}

export function runTranscriptInventorySweep(
  stateDir: string,
  options: TranscriptInventorySweepOptions = {}
): Promise<TranscriptByteInventory | null> {
  const forkWorker = options.forkWorker ?? forkInventoryWorker;
  return new Promise((resolve) => {
    let settled = false;
    let worker: Worker | null = null;
    let timer: NodeJS.Timeout | undefined;

    const settle = (inventory: TranscriptByteInventory | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      worker?.terminate().catch(() => {});
      resolve(inventory);
    };

    try {
      worker = forkWorker();
    } catch {
      settle(null);
      return;
    }

    timer = setTimeout(
      () => settle(null),
      TRANSCRIPT_INVENTORY_SWEEP_TIMEOUT_MS
    );
    timer.unref?.();

    worker.on("message", (raw: unknown) => {
      if (settled) {
        return;
      }
      const claimedSuccess =
        typeof raw === "object" &&
        raw !== null &&
        (raw as { ok?: unknown }).ok === true;
      if (!claimedSuccess) {
        settle(null);
        return;
      }
      const inventory = (raw as { inventory?: unknown }).inventory;
      if (isTranscriptByteInventory(inventory)) {
        settle(inventory);
        return;
      }
      options.onMalformedReply?.();
      settle(null);
    });
    worker.on("error", () => settle(null));
    worker.on("exit", () => settle(null));

    worker.postMessage({ stateDir } satisfies TranscriptInventoryWorkerRequest);
  });
}
