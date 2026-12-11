import type { CommentsDataSource } from "@repo/app/shared/comments/comments-data-source";
import { startListenerPoll } from "@repo/realtime-client/poll";
import type {
  RealtimeChannelListener,
  RealtimeClientPort,
} from "@repo/realtime-client/port";

export function queuedCommentReads(
  source: CommentsDataSource,
  concurrency: number
): CommentsDataSource {
  let running = 0;
  const waiting: Array<() => void> = [];
  const release = () => {
    running -= 1;
    waiting.shift()?.();
  };
  const acquire = (signal: AbortSignal | undefined) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      if (running < concurrency) {
        running += 1;
        resolve();
        return;
      }
      const start = () => {
        signal?.removeEventListener("abort", abandon);
        running += 1;
        resolve();
      };
      const abandon = () => {
        const index = waiting.indexOf(start);
        if (index !== -1) {
          waiting.splice(index, 1);
        }
        reject(signal?.reason);
      };
      waiting.push(start);
      signal?.addEventListener("abort", abandon, { once: true });
    });
  const limited = async <Value>(
    signal: AbortSignal | undefined,
    read: () => Promise<Value>
  ): Promise<Value> => {
    await acquire(signal);
    try {
      return await read();
    } finally {
      release();
    }
  };
  return {
    ...source,
    list: (targetId, options) =>
      limited(options?.signal, () => source.list(targetId, options)),
    getThread: (threadId, options) =>
      limited(options?.signal, () => source.getThread(threadId, options)),
  };
}

export function budgetedRealtimePort(
  client: RealtimeClientPort,
  budget: number
): RealtimeClientPort {
  const joined = new Map<string, number>();
  const waiting: Array<{ channel: string; promote: () => void }> = [];
  let promotionQueued = false;
  const promoteWaiting = () => {
    promotionQueued = false;
    let next = waiting[0];
    while (next && (joined.has(next.channel) || joined.size < budget)) {
      waiting.shift();
      next.promote();
      next = waiting[0];
    }
  };
  const attach = (
    channel: string,
    listener: RealtimeChannelListener
  ): (() => void) => {
    joined.set(channel, (joined.get(channel) ?? 0) + 1);
    const leave = client.join(channel, listener);
    return () => {
      leave();
      const remaining = (joined.get(channel) ?? 1) - 1;
      if (remaining > 0) {
        joined.set(channel, remaining);
        return;
      }
      joined.delete(channel);
      if (!promotionQueued && waiting.length > 0) {
        promotionQueued = true;
        queueMicrotask(promoteWaiting);
      }
    };
  };
  return {
    join(channel, listener) {
      let detach: () => void;
      if (joined.has(channel) || joined.size < budget) {
        detach = attach(channel, listener);
      } else {
        const poll = startListenerPoll(listener, false);
        const waiter = {
          channel,
          promote: () => {
            poll?.stop();
            detach = attach(channel, listener);
          },
        };
        waiting.push(waiter);
        detach = () => {
          poll?.stop();
          const index = waiting.indexOf(waiter);
          if (index !== -1) {
            waiting.splice(index, 1);
          }
        };
      }
      let left = false;
      return () => {
        if (left) {
          return;
        }
        left = true;
        detach();
      };
    },
    status: () => client.status(),
    onStatus: (callback) => client.onStatus(callback),
  };
}
