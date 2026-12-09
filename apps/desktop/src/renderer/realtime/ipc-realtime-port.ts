import { type PollLoop, startListenerPoll } from "@repo/realtime-client/poll";
import {
  applyResyncRule,
  type RealtimeChannelListener,
  type RealtimeClientPort,
  RealtimeStatus,
} from "@repo/realtime-client/port";
import {
  RealtimeErrorCode,
  type RealtimeErrorCode as RealtimeErrorCodeValue,
} from "@repo/realtime-contract/error-codes";
import {
  type DesktopRealtimeApi,
  type DesktopRealtimeEvent,
  DesktopRealtimeEventKind,
  desktopRealtimeEventSchema,
  desktopRealtimeJoinResultSchema,
} from "../../shared/desktop-realtime-contract";

export type IpcRealtimePort = RealtimeClientPort & {
  dispose: () => void;
};

export function createIpcRealtimePort(
  api: DesktopRealtimeApi
): IpcRealtimePort {
  let status: RealtimeStatus = RealtimeStatus.Connecting;
  let statusEpoch = 0;
  let disposed = false;
  const entries = new Map<string, ChannelEntry>();
  const statusCallbacks = new Set<(next: RealtimeStatus) => void>();

  const isLive = (entry: ChannelEntry) =>
    entry.joined &&
    entries.get(entry.channel) === entry &&
    status === RealtimeStatus.Open;

  const updateLiveness = (entry: ChannelEntry) => {
    const live = isLive(entry);
    for (const subscription of entry.subscriptions) {
      subscription.poll?.setLive(live);
    }
  };

  const setStatus = (next: RealtimeStatus) => {
    if (next === status) {
      return;
    }
    status = next;
    for (const entry of entries.values()) {
      if (next !== RealtimeStatus.Open) {
        entry.joined = false;
      }
      updateLiveness(entry);
    }
    for (const callback of [...statusCallbacks]) {
      callback(next);
    }
  };

  const markJoined = (entry: ChannelEntry) => {
    if (entry.joined || entries.get(entry.channel) !== entry) {
      return;
    }
    entry.joined = true;
    const joinedAt = Date.now();
    for (const subscription of [...entry.subscriptions]) {
      applyResyncRule(subscription.listener, joinedAt);
    }
    updateLiveness(entry);
  };

  const drop = (entry: ChannelEntry, code: RealtimeErrorCodeValue) => {
    if (entries.get(entry.channel) === entry) {
      entries.delete(entry.channel);
    }
    entry.joined = false;
    updateLiveness(entry);
    for (const subscription of [...entry.subscriptions]) {
      subscription.listener.onError?.(code);
    }
  };

  const onEvent = (event: DesktopRealtimeEvent) => {
    if (event.event === DesktopRealtimeEventKind.Status) {
      statusEpoch += 1;
      setStatus(event.status);
      return;
    }
    const entry = entries.get(event.channel);
    if (entry === undefined) {
      return;
    }
    switch (event.event) {
      case DesktopRealtimeEventKind.Signal:
        for (const subscription of [...entry.subscriptions]) {
          subscription.listener.onSignal(event.signal);
        }
        return;
      case DesktopRealtimeEventKind.Resync:
        for (const subscription of [...entry.subscriptions]) {
          subscription.listener.onResync();
        }
        return;
      case DesktopRealtimeEventKind.Joined:
        markJoined(entry);
        return;
      case DesktopRealtimeEventKind.Error:
        drop(entry, event.code);
        return;
      default:
        assertNever(event);
    }
  };

  const unsubscribe = api.onEvent((raw) => {
    const parsed = desktopRealtimeEventSchema.safeParse(raw);
    if (parsed.success && !disposed) {
      onEvent(parsed.data);
    }
  });

  const requestJoin = (entry: ChannelEntry) => {
    const epoch = statusEpoch;
    invokeQuietly(
      () => api.join({ channel: entry.channel }),
      (raw) => {
        const result = desktopRealtimeJoinResultSchema.safeParse(raw);
        if (
          !result.success ||
          epoch !== statusEpoch ||
          entries.get(entry.channel) !== entry
        ) {
          return;
        }
        setStatus(result.data.status);
        if (result.data.joined) {
          markJoined(entry);
        }
      }
    );
  };

  const leave = (entry: ChannelEntry, subscription: Subscription) => {
    if (!entry.subscriptions.delete(subscription)) {
      return;
    }
    subscription.poll?.stop();
    if (entry.subscriptions.size > 0 || entries.get(entry.channel) !== entry) {
      return;
    }
    entries.delete(entry.channel);
    invokeQuietly(() => api.leave({ channel: entry.channel }));
  };

  return {
    join(channel, listener) {
      if (disposed) {
        listener.onError?.(RealtimeErrorCode.Internal);
        const poll = startListenerPoll(listener, false);
        return () => poll?.stop();
      }
      const subscription: Subscription = { listener };
      let entry = entries.get(channel);
      if (entry === undefined) {
        entry = {
          channel,
          subscriptions: new Set([subscription]),
          joined: false,
        };
        entries.set(channel, entry);
        requestJoin(entry);
      } else {
        entry.subscriptions.add(subscription);
        if (entry.joined) {
          applyResyncRule(listener, Date.now());
        }
      }
      subscription.poll = startListenerPoll(listener, isLive(entry));
      const joined = entry;
      return () => leave(joined, subscription);
    },
    status: () => status,
    onStatus(callback) {
      statusCallbacks.add(callback);
      return () => {
        statusCallbacks.delete(callback);
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      unsubscribe();
      for (const entry of [...entries.values()]) {
        for (const subscription of entry.subscriptions) {
          subscription.poll?.stop();
        }
        invokeQuietly(() => api.leave({ channel: entry.channel }));
      }
      entries.clear();
    },
  };
}

type Subscription = {
  listener: RealtimeChannelListener;
  poll?: PollLoop;
};

type ChannelEntry = {
  channel: string;
  subscriptions: Set<Subscription>;
  joined: boolean;
};
function invokeQuietly(
  invoke: () => Promise<unknown>,
  onResult?: (raw: unknown) => void
): void {
  let pending: Promise<unknown>;
  try {
    pending = invoke();
  } catch {
    return;
  }
  pending.then(
    (raw) => onResult?.(raw),
    () => undefined
  );
}

function assertNever(value: never): never {
  throw new Error(`Unhandled realtime event: ${JSON.stringify(value)}`);
}
