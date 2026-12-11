import type { Duplex } from "node:stream";
import { createTokenBucket } from "@repo/http-service/token-bucket";
import { DocSyncCount, emitDocSyncMetric } from "../telemetry/metrics";
import { answerUpgrade } from "./connection-hooks";

export const UPGRADE_BURST = 50;
export const UPGRADE_REFILL_PER_SECOND = 50;
export const UPGRADE_MAX_WAIT_MS = 20_000;
export const UPGRADE_MAX_QUEUED = 2500;

export const SERVICE_UNAVAILABLE_UPGRADE_RESPONSE =
  "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";

export type UpgradePacingLimit = {
  burst: number;
  refillPerSecond: number;
  maxWaitMs: number;
  maxQueued: number;
};

export type UpgradePacing = {
  onUpgrade: (payload: { socket: Duplex }) => Promise<void>;
  close: () => void;
};

export function createUpgradePacing({
  burst,
  refillPerSecond,
  maxWaitMs,
  maxQueued,
  now = Date.now,
}: UpgradePacingLimit & { now?: () => number }): UpgradePacing {
  const bucket = createTokenBucket({ burst, refillPerSecond }, now);
  const slotMs = MS_PER_SECOND / refillPerSecond;
  const queue: Waiter[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const release = () => {
    timer = undefined;
    const at = now();
    while (queue.length > 0) {
      if (bucket.take()) {
        queue.shift()?.admit();
      } else if ((queue[0]?.deadline ?? at) <= at) {
        queue.shift()?.refuse();
      } else {
        break;
      }
    }
    arm();
  };

  const arm = () => {
    const head = queue[0];
    if (head === undefined || timer !== undefined) {
      return;
    }
    const delayMs = Math.min(slotMs, Math.max(0, head.deadline - now()));
    timer = setTimeout(release, delayMs);
    timer.unref();
  };

  const enqueue = (socket: Duplex): Promise<void> =>
    new Promise((resolve, reject) => {
      const gone = () => {
        socket.off("close", gone);
        socket.off("end", gone);
        socket.off("error", gone);
        const index = queue.indexOf(waiter);
        if (index !== -1) {
          queue.splice(index, 1);
        }
        if (queue.length === 0) {
          clearTimeout(timer);
          timer = undefined;
        }
        socket.destroy();
        reject();
      };
      const settle = () => {
        socket.off("close", gone);
        socket.off("end", gone);
        socket.off("error", gone);
      };
      const waiter: Waiter = {
        deadline: now() + maxWaitMs,
        admit: () => {
          settle();
          resolve();
        },
        refuse: () => {
          settle();
          answerUnavailable(socket);
          reject();
        },
      };
      socket.once("close", gone);
      socket.once("end", gone);
      socket.once("error", gone);
      queue.push(waiter);
      arm();
    });

  return {
    onUpgrade: ({ socket }) => {
      if (closed) {
        answerUnavailable(socket);
        return Promise.reject();
      }
      if (queue.length === 0 && bucket.take()) {
        return Promise.resolve();
      }
      if (queue.length >= maxQueued) {
        answerUnavailable(socket);
        return Promise.reject();
      }
      return enqueue(socket);
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      timer = undefined;
      for (const waiter of queue.splice(0)) {
        waiter.refuse();
      }
    },
  };
}

type Waiter = {
  deadline: number;
  admit: () => void;
  refuse: () => void;
};

const MS_PER_SECOND = 1000;

function answerUnavailable(socket: Duplex): void {
  answerUpgrade(socket, SERVICE_UNAVAILABLE_UPGRADE_RESPONSE);
  emitDocSyncMetric({ metric: DocSyncCount.UpgradesRefused, count: 1 });
}
