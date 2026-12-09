import { runOutsideStoreReadCancellation } from "./db-host/store-read-cancellation.js";

import type { WriteSerializer } from "./prisma-client.js";

export const WriteQueueCancelOutcome = {
  None: "none",
  Queued: "queued",
  Running: "running",
} as const;
export type WriteQueueCancelOutcome =
  (typeof WriteQueueCancelOutcome)[keyof typeof WriteQueueCancelOutcome];

export class WriteQueueCancelledError extends Error {
  constructor(message = "write-queue task evicted") {
    super(message);
    this.name = "WriteQueueCancelledError";
  }
}

export type WriteQueueTaskToken = string;

export const WriteDispatchState = {
  Queued: "queued",
  Dispatched: "dispatched",
  Absent: "absent",
} as const;
export type WriteDispatchState =
  (typeof WriteDispatchState)[keyof typeof WriteDispatchState];

export type WriteDispatchProbe = {
  state: WriteDispatchState;
  taskSeq: number | null;
};

export const WriteQueueTaskPhase = {
  Queued: "queued",
  Dispatched: "dispatched",
  Settled: "settled",
} as const;
export type WriteQueueTaskPhase =
  (typeof WriteQueueTaskPhase)[keyof typeof WriteQueueTaskPhase];

export type WriteQueueTaskObserver = (
  token: WriteQueueTaskToken,
  phase: WriteQueueTaskPhase,
  taskSeq: number
) => void;

export const WriteQueueClass = {
  Bulk: "bulk",
  Interactive: "interactive",
} as const;
export type WriteQueueClass =
  (typeof WriteQueueClass)[keyof typeof WriteQueueClass];

export type WriteQueueRunOptions = {
  class?: WriteQueueClass;
};

export type WriteQueue = {
  run<T>(
    fn: () => Promise<T>,
    token?: WriteQueueTaskToken,
    opts?: WriteQueueRunOptions
  ): Promise<T>;
  cancel(token: WriteQueueTaskToken, reason?: Error): WriteQueueCancelOutcome;
  probeUndispatchedTask(token: WriteQueueTaskToken): WriteDispatchProbe;
  drain(): Promise<void>;
};

const INTERACTIVE_BURST_PER_BULK = 4;

type QueuedTask = {
  readonly token: WriteQueueTaskToken | undefined;
  readonly writeClass: WriteQueueClass;
  readonly seq: number;
  start: () => void;
  evict: (reason: Error) => void;
  settled: boolean;
  dispatched: boolean;
};

export function createWriteQueue(observe?: WriteQueueTaskObserver): WriteQueue {
  const interactiveQueue: QueuedTask[] = [];
  const bulkQueue: QueuedTask[] = [];

  const report = (record: QueuedTask, phase: WriteQueueTaskPhase): void => {
    if (!(observe && record.token !== undefined)) {
      return;
    }
    try {
      observe(record.token, phase, record.seq);
    } catch {}
  };
  let runningTask: QueuedTask | null = null;
  let nextSeq = 0;
  let interactiveSinceBulk = 0;
  let drainWaiters: Array<() => void> = [];

  const isIdle = (): boolean =>
    runningTask === null &&
    interactiveQueue.length === 0 &&
    bulkQueue.length === 0;

  const settleDrainWaiters = (): void => {
    if (drainWaiters.length > 0 && isIdle()) {
      const waiters = drainWaiters;
      drainWaiters = [];
      for (const resolve of waiters) {
        resolve();
      }
    }
  };

  const queueFor = (record: QueuedTask): QueuedTask[] =>
    record.writeClass === WriteQueueClass.Bulk ? bulkQueue : interactiveQueue;

  const earliestLiveTaskFor = (
    token: WriteQueueTaskToken
  ): QueuedTask | undefined => {
    let target: QueuedTask | undefined;
    const consider = (t: QueuedTask | null): void => {
      if (!t || t.token !== token || t.settled) {
        return;
      }
      if (!target || t.seq < target.seq) {
        target = t;
      }
    };
    for (const t of interactiveQueue) {
      consider(t);
    }
    for (const t of bulkQueue) {
      consider(t);
    }
    consider(runningTask);
    return target;
  };

  const removeTask = (record: QueuedTask): void => {
    const queue = queueFor(record);
    const idx = queue.indexOf(record);
    if (idx !== -1) {
      queue.splice(idx, 1);
    }
  };

  const selectNext = (): QueuedTask | undefined => {
    const hasInteractive = interactiveQueue.length > 0;
    const hasBulk = bulkQueue.length > 0;
    if (hasInteractive && !hasBulk) {
      return interactiveQueue[0];
    }
    if (hasBulk && !hasInteractive) {
      return bulkQueue[0];
    }
    if (!(hasInteractive || hasBulk)) {
      return undefined;
    }
    if (interactiveSinceBulk < INTERACTIVE_BURST_PER_BULK) {
      return interactiveQueue[0];
    }
    return bulkQueue[0];
  };

  const pump = (): void => {
    if (runningTask !== null) {
      return;
    }
    const next = selectNext();
    if (!next) {
      settleDrainWaiters();
      return;
    }
    removeTask(next);
    if (next.writeClass === WriteQueueClass.Bulk) {
      interactiveSinceBulk = 0;
    } else {
      interactiveSinceBulk += 1;
    }
    runningTask = next;
    next.dispatched = true;
    report(next, WriteQueueTaskPhase.Dispatched);
    next.start();
  };

  return {
    run<T>(
      fn: () => Promise<T>,
      token?: WriteQueueTaskToken,
      opts?: WriteQueueRunOptions
    ): Promise<T> {
      const writeClass = opts?.class ?? WriteQueueClass.Interactive;
      let sharedRun: Promise<T> | null = null;
      const startFn = (): Promise<T> => {
        if (!sharedRun) {
          sharedRun = runOutsideStoreReadCancellation(() =>
            Promise.resolve().then(fn)
          );
        }
        return sharedRun;
      };

      const record: QueuedTask = {
        token,
        writeClass,
        seq: nextSeq,
        settled: false,
        dispatched: false,
        start: () => undefined,
        evict: () => undefined,
      };
      nextSeq += 1;

      const caller = new Promise<T>((resolve, reject) => {
        record.start = (): void => {
          const advance = (): void => {
            if (runningTask === record) {
              runningTask = null;
            }
            pump();
          };
          startFn().then(
            (value) => {
              if (!record.settled) {
                record.settled = true;
                report(record, WriteQueueTaskPhase.Settled);
                resolve(value);
              }
              advance();
            },
            (error) => {
              if (!record.settled) {
                record.settled = true;
                report(record, WriteQueueTaskPhase.Settled);
                reject(
                  error instanceof Error ? error : new Error(String(error))
                );
              }
              advance();
            }
          );
        };
        record.evict = (reason: Error): void => {
          if (record.settled) {
            return;
          }
          record.settled = true;
          report(record, WriteQueueTaskPhase.Settled);
          reject(reason);
          if (!record.dispatched) {
            removeTask(record);
            pump();
          }
        };
      });

      queueFor(record).push(record);
      report(record, WriteQueueTaskPhase.Queued);
      caller.catch(() => undefined);
      pump();
      return caller;
    },

    cancel(
      token: WriteQueueTaskToken,
      reason: Error = new WriteQueueCancelledError()
    ): WriteQueueCancelOutcome {
      const target = earliestLiveTaskFor(token);
      if (!target) {
        return WriteQueueCancelOutcome.None;
      }
      const dispatched = target.dispatched;
      target.evict(reason);
      return dispatched
        ? WriteQueueCancelOutcome.Running
        : WriteQueueCancelOutcome.Queued;
    },

    probeUndispatchedTask(token: WriteQueueTaskToken): WriteDispatchProbe {
      const target = earliestLiveTaskFor(token);
      if (!target) {
        return { state: WriteDispatchState.Absent, taskSeq: null };
      }
      return {
        state: target.dispatched
          ? WriteDispatchState.Dispatched
          : WriteDispatchState.Queued,
        taskSeq: target.seq,
      };
    },

    drain(): Promise<void> {
      if (isIdle()) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        drainWaiters.push(resolve);
      });
    },
  };
}

export function withCommittedWriteObserver(
  queue: WriteQueue,
  notify: () => void
): WriteSerializer {
  const notifySafely = (): void => {
    try {
      swallowRejection(notify());
    } catch {}
  };
  return {
    run: (fn, token, opts) =>
      queue.run(
        async () => {
          const value = await fn();
          notifySafely();
          return value;
        },
        token,
        opts
      ),
  };
}

function swallowRejection(value: unknown): void {
  if (value instanceof Promise) {
    value.catch(() => undefined);
  }
}
