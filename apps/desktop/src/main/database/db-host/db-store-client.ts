import { Worker } from "node:worker_threads";
import { DbStoreOpDeadlineError } from "../../../shared/db-store-op-deadline-error.js";
import {
  DB_HOST_EXITED_SIGNATURE,
  STORE_OPEN_TIMEOUT_SIGNATURE,
} from "../../../shared/transient-db-host-error.js";
import type { DurableLogLevel } from "../../logging/durable-log-sink.js";
import type { TelemetryEventPayload } from "../../telemetry/telemetry-protocol.js";
import type {
  WriteQueueTaskPhase,
  WriteQueueTaskToken,
} from "../write-queue.js";
import {
  DbHostDataCloneError,
  type DbHostError,
  type DbHostInitOptions,
  type DbHostUserIdentity,
} from "./db-host-protocol.js";
import { EncodedDbHostResult } from "./db-host-result-codec.js";
import {
  STORE_CLOSE_DEADLINE_MS,
  STORE_HEAVY_DEADLINE_MS,
  STORE_OPEN_DEADLINE_MS,
  STORE_UNRESPONSIVE_DEADLINE_MS,
  storeExecuteDeadlineMs,
} from "./db-store-deadlines.js";
import {
  type DbStoreRequest,
  DbStoreRequestKind,
  type DbStoreResponse,
  DbStoreResponseKind,
  isDbStoreResponse,
} from "./db-store-protocol.js";

export type DbStoreWorkerHandle = {
  on(event: "message", listener: (value: unknown) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  postMessage(message: DbStoreRequest): void;
  terminate(): Promise<number>;
};

export type DbStoreClientDeps = {
  onEmit: (sessionId: string) => void;
  onSessionTerminal: (notice: { sessionId: string; status: string }) => void;
  onCommittedWrite: () => void;
  onWriteTask: (
    token: WriteQueueTaskToken,
    phase: WriteQueueTaskPhase,
    taskSeq: number
  ) => void;
  onLog: (message: string) => void;
  onDurableLog: (level: DurableLogLevel, line: string) => void;
  onTelemetry: (event: TelemetryEventPayload) => void;
  onDeath: (reason: string) => void;
  createWorker?: () => DbStoreWorkerHandle;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  nowFn?: () => number;
};

export type DbStoreClient = {
  open: (options: DbHostInitOptions) => Promise<void>;
  execute: (
    op: string,
    args: unknown[],
    cancellationToken?: string
  ) => Promise<unknown>;
  cancelRead: (token: string) => void;
  setIdentity: (identity: DbHostUserIdentity) => void;
  close: () => Promise<void>;
  terminate: () => Promise<void>;
  latestStoreMemory: () => { heapUsed: number; rss: number } | null;
};

type PendingExecute = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  op: string;
  isHeavy: boolean;
  queuedBehindHeavy: boolean;
  postedAt: number;
  deadlineMs: number;
};

type OverdueExecute = {
  op: string;
  isHeavy: boolean;
  postedAt: number;
  timer: ReturnType<typeof setTimeout>;
};

export class DbStoreRelayedError extends Error {
  readonly serialized: DbHostError;

  constructor(serialized: DbHostError) {
    super(serialized.message);
    this.name = serialized.name ?? "Error";
    if (serialized.stack) {
      this.stack = serialized.stack;
    }
    this.serialized = serialized;
  }
}

export function serializedDbStoreError(error: unknown): DbHostError | null {
  return error instanceof DbStoreRelayedError ? error.serialized : null;
}

function describeMessageKind(message: unknown): string {
  if (typeof message !== "object" || message === null) {
    return typeof message;
  }
  const kind = (message as { kind?: unknown }).kind;
  return typeof kind === "string" ? kind : "absent";
}

function storeDeathError(reason: string): Error {
  return new Error(`${DB_HOST_EXITED_SIGNATURE}: ${reason}`);
}

function rebuildStoreError(error: DbHostError | undefined): Error {
  return new DbStoreRelayedError(
    error ?? { message: "db-host store op failed" }
  );
}

function defaultCreateWorker(): DbStoreWorkerHandle {
  return new Worker(new URL("./db-store-worker.js", import.meta.url));
}

export function createDbStoreClient(deps: DbStoreClientDeps): DbStoreClient {
  const setTimeoutFn = deps.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout;
  const nowFn = deps.nowFn ?? Date.now;
  const worker = (deps.createWorker ?? defaultCreateWorker)();
  const pending = new Map<number, PendingExecute>();
  const overdue = new Map<number, OverdueExecute>();
  let unresponsiveTimer: ReturnType<typeof setTimeout> | null = null;
  let nextId = 1;
  let storeMemory: { heapUsed: number; rss: number } | null = null;
  let opened: { resolve: () => void; reject: (error: Error) => void } | null =
    null;
  let closed: (() => void) | null = null;
  let dead = false;
  let heavyInFlight = 0;

  const die = (reason: string): void => {
    if (dead) {
      return;
    }
    dead = true;
    const abandoned = [...pending.values()];
    pending.clear();
    overdue.clear();
    heavyInFlight = 0;
    if (unresponsiveTimer !== null) {
      clearTimeoutFn(unresponsiveTimer);
      unresponsiveTimer = null;
    }
    for (const entry of abandoned) {
      clearTimeoutFn(entry.timer);
      entry.reject(storeDeathError(reason));
    }
    opened?.reject(storeDeathError(reason));
    opened = null;
    closed?.();
    closed = null;
    deps.onDeath(reason);
  };

  const armUnresponsiveWatch = (): void => {
    if (unresponsiveTimer !== null || dead) {
      return;
    }
    if (pending.size + overdue.size === 0) {
      return;
    }
    unresponsiveTimer = setTimeoutFn(() => {
      unresponsiveTimer = null;
      const outstanding = pending.size + overdue.size;
      if (outstanding === 0) {
        return;
      }
      die(
        `store thread is unresponsive: no reply to any of ${outstanding} outstanding op(s) in ${STORE_UNRESPONSIVE_DEADLINE_MS}ms`
      );
    }, STORE_UNRESPONSIVE_DEADLINE_MS);
  };

  const noteStoreReplied = (): void => {
    if (unresponsiveTimer !== null) {
      clearTimeoutFn(unresponsiveTimer);
      unresponsiveTimer = null;
    }
    armUnresponsiveWatch();
  };

  const clearUnresponsiveWatchWhenIdle = (): void => {
    if (unresponsiveTimer === null || pending.size + overdue.size > 0) {
      return;
    }
    clearTimeoutFn(unresponsiveTimer);
    unresponsiveTimer = null;
  };

  const abandonOverdue = (id: number): void => {
    const late = overdue.get(id);
    if (!late) {
      return;
    }
    overdue.delete(id);
    clearTimeoutFn(late.timer);
    if (late.isHeavy) {
      releaseHeavy();
    }
    deps.onLog(
      `db-host store op "${late.op}" never answered; giving up on it ${nowFn() - late.postedAt}ms after it was posted`
    );
    clearUnresponsiveWatchWhenIdle();
  };

  const failOverdue = (id: number): void => {
    const entry = pending.get(id);
    if (!entry) {
      return;
    }
    pending.delete(id);
    clearTimeoutFn(entry.timer);
    overdue.set(id, {
      op: entry.op,
      isHeavy: entry.isHeavy,
      postedAt: entry.postedAt,
      timer: setTimeoutFn(() => abandonOverdue(id), entry.deadlineMs),
    });
    const elapsedMs = nowFn() - entry.postedAt;
    deps.onLog(
      `db-host store op "${entry.op}" missed its ${entry.deadlineMs}ms deadline after ${elapsedMs}ms; failing that op only, the store thread is still up`
    );
    entry.reject(
      new DbStoreOpDeadlineError(entry.op, entry.deadlineMs, elapsedMs)
    );
    armUnresponsiveWatch();
  };

  const armExecuteTimer = (
    id: number,
    deadlineMs: number
  ): ReturnType<typeof setTimeout> =>
    setTimeoutFn(() => {
      failOverdue(id);
    }, deadlineMs);

  const rearmQueuedOps = (): void => {
    for (const [id, entry] of pending) {
      if (!entry.queuedBehindHeavy) {
        continue;
      }
      clearTimeoutFn(entry.timer);
      entry.queuedBehindHeavy = false;
      entry.deadlineMs = storeExecuteDeadlineMs(entry.op);
      entry.timer = armExecuteTimer(id, entry.deadlineMs);
    }
  };

  const releaseHeavy = (): void => {
    heavyInFlight -= 1;
    if (heavyInFlight === 0) {
      rearmQueuedOps();
    }
  };

  const settleExecute = (
    id: number,
    ok: boolean,
    value: unknown,
    error: DbHostError | undefined
  ): void => {
    const late = overdue.get(id);
    if (late) {
      overdue.delete(id);
      if (late.isHeavy) {
        releaseHeavy();
      }
      noteStoreReplied();
      deps.onLog(
        `db-host store op "${late.op}" ${ok ? "succeeded" : `failed (${error?.message ?? "no message"})`} ${nowFn() - late.postedAt}ms after it was posted, past its deadline; its caller was already failed`
      );
      return;
    }
    const entry = pending.get(id);
    if (!entry) {
      return;
    }
    pending.delete(id);
    clearTimeoutFn(entry.timer);
    if (entry.isHeavy) {
      releaseHeavy();
    }
    noteStoreReplied();
    if (ok) {
      entry.resolve(value);
      return;
    }
    entry.reject(rebuildStoreError(error));
  };

  const handleMessage = (message: DbStoreResponse): void => {
    switch (message.kind) {
      case DbStoreResponseKind.Opened:
        if (message.error) {
          opened?.reject(rebuildStoreError(message.error));
        } else {
          opened?.resolve();
        }
        opened = null;
        return;
      case DbStoreResponseKind.Result:
        settleExecute(
          message.id,
          message.ok,
          message.encoded === undefined
            ? message.value
            : new EncodedDbHostResult(message.encoded),
          message.error
        );
        return;
      case DbStoreResponseKind.CommittedWrite:
        deps.onCommittedWrite();
        return;
      case DbStoreResponseKind.WriteTask:
        deps.onWriteTask(message.token, message.phase, message.taskSeq);
        return;
      case DbStoreResponseKind.Emit:
        deps.onEmit(message.sessionId);
        return;
      case DbStoreResponseKind.SessionTerminal:
        deps.onSessionTerminal({
          sessionId: message.sessionId,
          status: message.status,
        });
        return;
      case DbStoreResponseKind.Log:
        deps.onLog(message.message);
        return;
      case DbStoreResponseKind.DurableLog:
        deps.onDurableLog(message.level, message.line);
        return;
      case DbStoreResponseKind.Telemetry:
        deps.onTelemetry(message.event);
        return;
      case DbStoreResponseKind.Heap:
        storeMemory = { heapUsed: message.heapUsed, rss: message.rss };
        return;
      case DbStoreResponseKind.Closed:
        closed?.();
        closed = null;
        return;
      default:
        return;
    }
  };

  worker.on("message", (message: unknown) => {
    if (isDbStoreResponse(message)) {
      handleMessage(message);
      return;
    }
    deps.onLog(
      `db-host store thread sent a malformed message (kind: ${describeMessageKind(message)}); ignoring it`
    );
  });
  worker.on("error", (error: Error) => {
    die(`store thread error: ${error.message}`);
  });
  worker.on("exit", (code: number) => {
    die(`store thread exited with code ${code}`);
  });

  const post = (op: string, message: DbStoreRequest): void => {
    try {
      worker.postMessage(message);
    } catch (error) {
      throw new DbHostDataCloneError(op, error);
    }
  };

  return {
    open(options: DbHostInitOptions): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeoutFn(() => {
          die(`${STORE_OPEN_TIMEOUT_SIGNATURE} ${STORE_OPEN_DEADLINE_MS}ms`);
        }, STORE_OPEN_DEADLINE_MS);
        opened = {
          resolve: () => {
            clearTimeoutFn(timer);
            resolve();
          },
          reject: (error) => {
            clearTimeoutFn(timer);
            reject(error);
          },
        };
        post("store-open", {
          kind: DbStoreRequestKind.Open,
          options,
        });
      });
    },

    execute(
      op: string,
      args: unknown[],
      cancellationToken?: string
    ): Promise<unknown> {
      if (dead) {
        return Promise.reject(storeDeathError("store thread is gone"));
      }
      const id = nextId;
      nextId += 1;
      return new Promise<unknown>((resolve, reject) => {
        const ownDeadlineMs = storeExecuteDeadlineMs(op);
        const isHeavy = ownDeadlineMs === STORE_HEAVY_DEADLINE_MS;
        const queuedBehindHeavy = !isHeavy && heavyInFlight > 0;
        const deadlineMs = queuedBehindHeavy
          ? STORE_HEAVY_DEADLINE_MS
          : ownDeadlineMs;
        const timer = armExecuteTimer(id, deadlineMs);
        pending.set(id, {
          resolve,
          reject,
          timer,
          op,
          isHeavy,
          queuedBehindHeavy,
          postedAt: nowFn(),
          deadlineMs,
        });
        if (isHeavy) {
          heavyInFlight += 1;
        }
        armUnresponsiveWatch();
        try {
          post(op, {
            kind: DbStoreRequestKind.Execute,
            id,
            op,
            args,
            ...(cancellationToken === undefined ? {} : { cancellationToken }),
          });
        } catch (error) {
          pending.delete(id);
          if (isHeavy) {
            releaseHeavy();
          }
          clearTimeoutFn(timer);
          noteStoreReplied();
          reject(error as Error);
        }
      });
    },

    cancelRead(token: string): void {
      if (dead) {
        return;
      }
      post("store-cancel-read", {
        kind: DbStoreRequestKind.CancelRead,
        token,
      });
    },

    setIdentity(identity: DbHostUserIdentity): void {
      if (dead) {
        return;
      }
      post("store-set-identity", {
        kind: DbStoreRequestKind.SetIdentity,
        identity,
      });
    },

    close(): Promise<void> {
      if (dead) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const timer = setTimeoutFn(() => {
          closed = null;
          deps.onLog(
            `db-host store thread did not acknowledge close within ${STORE_CLOSE_DEADLINE_MS}ms; terminating it anyway`
          );
          resolve();
        }, STORE_CLOSE_DEADLINE_MS);
        closed = () => {
          clearTimeoutFn(timer);
          resolve();
        };
        post("store-close", { kind: DbStoreRequestKind.Close });
      });
    },

    async terminate(): Promise<void> {
      dead = true;
      await worker.terminate().catch(() => 0);
    },

    latestStoreMemory() {
      return storeMemory;
    },
  };
}
