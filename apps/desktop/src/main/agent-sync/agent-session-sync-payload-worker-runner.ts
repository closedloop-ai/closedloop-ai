import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { MetadataContentPolicy } from "@repo/lib/agent-sessions/metadata-preview";
import {
  createIdleTeardownTimer,
  HELPER_IDLE_TEARDOWN_MS,
} from "../util/idle-teardown-timer.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import type {
  AgentSessionPayloadPreparer,
  PreparedAgentSessionPayload,
} from "./agent-session-sync-payload.js";

export const PAYLOAD_WORKER_REQUEST_TIMEOUT_MS = 30_000;

type PendingRequest = {
  resolve: (payloads: PreparedAgentSessionPayload[]) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type PayloadWorkerResponse =
  | {
      requestId: string;
      ok: true;
      payloads: PreparedAgentSessionPayload[];
    }
  | {
      requestId: string;
      ok: false;
      error: string;
      errorName?: string;
    };

export function createAgentSessionPayloadWorkerPreparer(
  createWorker: () => Worker = createDefaultPayloadWorker,
  requestTimeoutMs: number = PAYLOAD_WORKER_REQUEST_TIMEOUT_MS,
  idleTeardownMs: number = HELPER_IDLE_TEARDOWN_MS
): AgentSessionPayloadPreparer {
  let worker: Worker | null = null;
  const pending = new Map<string, PendingRequest>();
  const idleTeardown = createIdleTeardownTimer(idleTeardownMs, () => {
    if (pending.size === 0) {
      discardWorker();
    }
  });
  const armIfQuiet = (): void => {
    if (worker && pending.size === 0) {
      idleTeardown.arm();
    }
  };

  const preparePayloads: AgentSessionPayloadPreparer = (
    sessions: SyncedAgentSession[],
    maxBytes: number,
    compress?: boolean,
    activityChunkingSupported?: boolean,
    contentPolicy?: MetadataContentPolicy,
    prRefChunkingSupported?: boolean,
    operationEvidenceUnboundedPaging?: boolean
  ) => {
    idleTeardown.cancel();
    const prepared = new Promise<PreparedAgentSessionPayload[]>(
      (resolve, reject) => {
        const requestId = randomUUID();
        const timer = setTimeout(() => {
          if (pending.delete(requestId)) {
            reject(
              new Error(
                `agent-session payload worker timed out after ${requestTimeoutMs}ms`
              )
            );
          }
          invalidateWorker(
            new Error(
              `agent-session payload worker terminated after a ${requestTimeoutMs}ms request timeout`
            )
          );
        }, requestTimeoutMs);
        timer.unref?.();
        pending.set(requestId, { resolve, reject, timer });
        try {
          getWorker().postMessage({
            requestId,
            sessions,
            maxBytes,
            compress: compress === true,
            activityChunkingSupported: activityChunkingSupported === true,
            prRefChunkingSupported: prRefChunkingSupported === true,
            operationEvidenceUnboundedPaging:
              operationEvidenceUnboundedPaging === true,
            contentPolicy,
          });
        } catch (dispatchError) {
          if (pending.delete(requestId)) {
            clearTimeout(timer);
            reject(
              dispatchError instanceof Error
                ? dispatchError
                : new Error(String(dispatchError))
            );
          }
        }
      }
    );
    prepared.then(armIfQuiet, armIfQuiet);
    return prepared;
  };
  preparePayloads.dispose = async () => {
    idleTeardown.cancel();
    rejectAll(new Error("agent-session payload worker disposed"));
    const currentWorker = worker;
    worker = null;
    await currentWorker?.terminate();
  };

  return preparePayloads;

  function getWorker(): Worker {
    if (worker) {
      return worker;
    }

    const created = createWorker();
    worker = created;
    created.unref();
    created.on("message", handleMessage);
    created.on("error", (error) => {
      if (worker !== created) {
        return;
      }
      rejectAll(error);
      worker = null;
    });
    created.on("exit", (code) => {
      if (worker !== created) {
        return;
      }
      worker = null;
      if (code !== 0) {
        rejectAll(new Error(`agent-session payload worker exited ${code}`));
      }
    });
    return created;
  }

  function discardWorker(): void {
    const currentWorker = worker;
    worker = null;
    currentWorker?.terminate().catch(() => {});
  }

  function handleMessage(message: PayloadWorkerResponse): void {
    const pendingRequest = pending.get(message.requestId);
    if (!pendingRequest) {
      return;
    }
    pending.delete(message.requestId);
    clearTimeout(pendingRequest.timer);
    if (message.ok) {
      pendingRequest.resolve(message.payloads);
      return;
    }
    pendingRequest.reject(
      reconstructWorkerError(message.error, message.errorName)
    );
  }

  function rejectAll(error: Error): void {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  }

  function invalidateWorker(error: Error): void {
    rejectAll(error);
    discardWorker();
  }
}

function createDefaultPayloadWorker(): Worker {
  return new Worker(
    new URL("./agent-session-sync-payload-worker.js", import.meta.url)
  );
}

function reconstructWorkerError(message: string, errorName?: string): Error {
  if (errorName === "TypeError") {
    return new TypeError(message);
  }
  return new Error(message);
}
