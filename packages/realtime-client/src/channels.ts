import {
  RealtimeErrorCode,
  type RealtimeErrorCode as RealtimeErrorCodeValue,
} from "@repo/realtime-contract/error-codes";
import {
  failureAckSchema,
  type JoinPayload,
  joinAckSchema,
  type LeavePayload,
  RealtimeEvent,
  resyncPayloadSchema,
  SIGNAL_MAX_CHANNELS_PER_CONNECTION,
  SIGNAL_MESSAGE_BURST,
  SIGNAL_MESSAGE_REFILL_PER_SECOND,
  signalPayloadSchema,
} from "@repo/realtime-contract/protocol";
import { type Backoff, backoffDelayMs } from "./backoff";
import { type PollLoop, startListenerPoll } from "./poll";
import { applyResyncRule, type RealtimeChannelListener } from "./port";

export type ChannelTransport = {
  isConnected: () => boolean;
  isOpen: () => boolean;
  emit: (event: string, payload: unknown, ack?: (ack: unknown) => void) => void;
};

export type ChannelRegistryOptions = {
  now: () => number;
  random: () => number;
  retriesForbiddenJoin: () => boolean;
};

export type ChannelRegistry = {
  join: (channel: string, listener: RealtimeChannelListener) => () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onStatusChange: () => void;
  onSignal: (payload: unknown) => void;
  onResync: (payload: unknown) => void;
  onChannelError: (channel: string, code: RealtimeErrorCodeValue) => void;
  failAll: (code: RealtimeErrorCodeValue) => void;
  chargeRefresh: () => void;
  dispose: () => void;
};

export function createChannelRegistry(
  transport: ChannelTransport,
  options: ChannelRegistryOptions
): ChannelRegistry {
  const entries = new Map<string, ChannelEntry>();
  const unsentLeaves: string[] = [];
  const budget = createEmitBudget(options.now);
  let pumpTimer: ReturnType<typeof setTimeout> | undefined;
  let leavesInFlight = 0;
  let connection = 0;

  const isLive = (entry: ChannelEntry) =>
    entry.phase === ChannelPhase.Joined &&
    entries.get(entry.channel) === entry &&
    transport.isOpen();

  const updateLiveness = (entry: ChannelEntry) => {
    const live = isLive(entry);
    for (const subscription of entry.subscriptions) {
      subscription.poll?.setLive(live);
    }
  };

  const sendJoin = (entry: ChannelEntry) => {
    clearRetry(entry);
    entry.phase = ChannelPhase.Joining;
    entry.sequence += 1;
    const sequence = entry.sequence;
    const payload: JoinPayload = { channel: entry.channel };
    transport.emit(RealtimeEvent.Join, payload, (ack) => {
      if (entries.get(entry.channel) === entry && entry.sequence === sequence) {
        onJoinAck(entry, ack);
      }
    });
  };

  const sendLeave = (channel: string) => {
    const sentOn = connection;
    leavesInFlight += 1;
    const payload: LeavePayload = { channel };
    transport.emit(RealtimeEvent.Leave, payload, (ack) => {
      if (sentOn !== connection) {
        return;
      }
      leavesInFlight -= 1;
      const refused = failureAckSchema.safeParse(ack);
      if (
        refused.success &&
        refused.data.code === RealtimeErrorCode.RateLimited &&
        !entries.has(channel)
      ) {
        unsentLeaves.push(channel);
      }
      schedulePump(0);
    });
  };

  const heldSlots = () => {
    let held = unsentLeaves.length + leavesInFlight;
    for (const entry of entries.values()) {
      if (entry.phase !== ChannelPhase.Pending) {
        held += 1;
      }
    }
    return held;
  };

  const schedulePump = (delayMs: number) => {
    if (pumpTimer !== undefined) {
      return;
    }
    pumpTimer = setTimeout(() => {
      pumpTimer = undefined;
      pump();
    }, delayMs);
  };

  const resetSends = () => {
    if (pumpTimer !== undefined) {
      clearTimeout(pumpTimer);
      pumpTimer = undefined;
    }
    unsentLeaves.length = 0;
    leavesInFlight = 0;
    connection += 1;
  };

  const pump = () => {
    if (!transport.isConnected()) {
      return;
    }
    for (const channel of [...unsentLeaves]) {
      if (!budget.take()) {
        schedulePump(MS_PER_EMIT_TOKEN);
        return;
      }
      unsentLeaves.shift();
      sendLeave(channel);
    }
    let held = heldSlots();
    for (const entry of entries.values()) {
      if (held >= SIGNAL_MAX_CHANNELS_PER_CONNECTION) {
        return;
      }
      if (entry.phase !== ChannelPhase.Pending) {
        continue;
      }
      if (!budget.take()) {
        schedulePump(MS_PER_EMIT_TOKEN);
        return;
      }
      sendJoin(entry);
      held += 1;
    }
  };

  const drop = (entry: ChannelEntry, code: RealtimeErrorCodeValue) => {
    retire(entries, entry);
    updateLiveness(entry);
    schedulePump(0);
    for (const subscription of [...entry.subscriptions]) {
      subscription.listener.onError?.(code);
    }
  };

  const onJoinAck = (entry: ChannelEntry, raw: unknown) => {
    const parsed = joinAckSchema.safeParse(raw);
    const ack = parsed.success
      ? parsed.data
      : { ok: false as const, code: RealtimeErrorCode.Internal };
    if (ack.ok) {
      entry.phase = ChannelPhase.Joined;
      entry.retryAttempt = 0;
      const ackedAt = options.now();
      for (const subscription of [...entry.subscriptions]) {
        applyResyncRule(subscription.listener, ackedAt);
      }
      updateLiveness(entry);
      return;
    }
    if (ack.code === RealtimeErrorCode.RateLimited) {
      entry.phase = ChannelPhase.RetryWait;
      const delayMs = backoffDelayMs(
        entry.retryAttempt,
        JOIN_RETRY_BACKOFF,
        options.random
      );
      entry.retryAttempt += 1;
      entry.retryTimer = setTimeout(() => {
        entry.retryTimer = undefined;
        entry.phase = ChannelPhase.Pending;
        pump();
      }, delayMs);
      return;
    }
    if (
      ack.code === RealtimeErrorCode.Forbidden &&
      options.retriesForbiddenJoin()
    ) {
      entry.phase = ChannelPhase.Pending;
      return;
    }
    drop(entry, ack.code);
  };

  const leave = (entry: ChannelEntry, subscription: Subscription) => {
    if (!entry.subscriptions.delete(subscription)) {
      return;
    }
    subscription.poll?.stop();
    if (entry.subscriptions.size > 0 || entries.get(entry.channel) !== entry) {
      return;
    }
    const wasSent =
      entry.phase === ChannelPhase.Joining ||
      entry.phase === ChannelPhase.Joined;
    retire(entries, entry);
    if (wasSent && transport.isConnected()) {
      if (budget.take()) {
        sendLeave(entry.channel);
      } else {
        unsentLeaves.push(entry.channel);
      }
    }
    schedulePump(0);
  };

  return {
    join(channel, listener) {
      const subscription: Subscription = { listener };
      let entry = entries.get(channel);
      if (entry === undefined) {
        entry = createEntry(channel);
        entries.set(channel, entry);
        entry.subscriptions.add(subscription);
        pump();
      } else {
        entry.subscriptions.add(subscription);
        if (entry.phase === ChannelPhase.Joined) {
          applyResyncRule(listener, options.now());
        }
      }
      subscription.poll = startListenerPoll(listener, isLive(entry));
      const joined = entry;
      return () => leave(joined, subscription);
    },
    onConnect() {
      budget.reset();
      pump();
    },
    onDisconnect() {
      resetSends();
      for (const entry of entries.values()) {
        clearRetry(entry);
        entry.phase = ChannelPhase.Pending;
        entry.sequence += 1;
      }
    },
    onStatusChange() {
      for (const entry of entries.values()) {
        updateLiveness(entry);
      }
    },
    onSignal(payload) {
      const parsed = signalPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        return;
      }
      const { channel, type, data } = parsed.data;
      const entry = entries.get(channel);
      if (entry === undefined) {
        return;
      }
      for (const subscription of [...entry.subscriptions]) {
        subscription.listener.onSignal({ type, data });
      }
    },
    onResync(payload) {
      const parsed = resyncPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        return;
      }
      const { channel } = parsed.data;
      const targets =
        channel === undefined
          ? [...entries.values()]
          : [entries.get(channel)].filter((entry) => entry !== undefined);
      for (const entry of targets) {
        for (const subscription of [...entry.subscriptions]) {
          subscription.listener.onResync();
        }
      }
    },
    onChannelError(channel, code) {
      const entry = entries.get(channel);
      if (entry !== undefined) {
        drop(entry, code);
      }
    },
    failAll(code) {
      for (const entry of [...entries.values()]) {
        drop(entry, code);
      }
    },
    chargeRefresh() {
      budget.spend();
    },
    dispose() {
      resetSends();
      for (const entry of [...entries.values()]) {
        retire(entries, entry);
        updateLiveness(entry);
      }
    },
  };
}

const ChannelPhase = {
  Pending: "pending",
  Joining: "joining",
  Joined: "joined",
  RetryWait: "retry_wait",
} as const;
type ChannelPhase = (typeof ChannelPhase)[keyof typeof ChannelPhase];

type Subscription = {
  listener: RealtimeChannelListener;
  poll?: PollLoop;
};

type ChannelEntry = {
  channel: string;
  subscriptions: Set<Subscription>;
  phase: ChannelPhase;
  sequence: number;
  retryAttempt: number;
  retryTimer: ReturnType<typeof setTimeout> | undefined;
};

function createEntry(channel: string): ChannelEntry {
  return {
    channel,
    subscriptions: new Set(),
    phase: ChannelPhase.Pending,
    sequence: 0,
    retryAttempt: 0,
    retryTimer: undefined,
  };
}

function retire(entries: Map<string, ChannelEntry>, entry: ChannelEntry): void {
  if (entries.get(entry.channel) === entry) {
    entries.delete(entry.channel);
  }
  clearRetry(entry);
  entry.sequence += 1;
}

function clearRetry(entry: ChannelEntry): void {
  if (entry.retryTimer !== undefined) {
    clearTimeout(entry.retryTimer);
    entry.retryTimer = undefined;
  }
}

const JOIN_RETRY_BACKOFF: Backoff = {
  minMs: 2000,
  maxMs: 30_000,
  randomizationFactor: 0.5,
};

const MS_PER_SECOND = 1000;

const MS_PER_EMIT_TOKEN = MS_PER_SECOND / SIGNAL_MESSAGE_REFILL_PER_SECOND;

const REFRESH_TOKEN_RESERVE = 1;

function createEmitBudget(now: () => number) {
  let tokens = SIGNAL_MESSAGE_BURST;
  let refilledAt = now();
  const refill = () => {
    const at = now();
    tokens = Math.min(
      SIGNAL_MESSAGE_BURST,
      tokens +
        (Math.max(0, at - refilledAt) * SIGNAL_MESSAGE_REFILL_PER_SECOND) /
          MS_PER_SECOND
    );
    refilledAt = at;
  };
  return {
    reset() {
      tokens = SIGNAL_MESSAGE_BURST;
      refilledAt = now();
    },
    take(): boolean {
      refill();
      if (tokens < 1 + REFRESH_TOKEN_RESERVE) {
        return false;
      }
      tokens -= 1;
      return true;
    },
    spend() {
      refill();
      tokens -= 1;
    },
  };
}
