import { type PollLoop, startListenerPoll } from "@repo/realtime-client/poll";
import {
  applyResyncRule,
  type RealtimeChannelListener,
  type RealtimeClientPort,
  RealtimeStatus,
} from "@repo/realtime-client/port";

export const SERVER_CHANNELS_PER_CONNECTION = 100;

export function createCappedRealtimePort(cap = SERVER_CHANNELS_PER_CONNECTION) {
  const joined = new Map<string, Set<RealtimeChannelListener>>();
  const refusedPolls = new Set<PollLoop>();
  const joinRequests: string[] = [];
  let refused = 0;
  const port: RealtimeClientPort = {
    join: (channel, listener) => {
      joinRequests.push(channel);
      const subscribers = joined.get(channel);
      if (subscribers) {
        subscribers.add(listener);
        applyResyncRule(listener, Date.now() + 1);
        return () => leave(channel, listener);
      }
      if (joined.size >= cap) {
        refused += 1;
        const poll = startListenerPoll(listener, false);
        if (poll) {
          refusedPolls.add(poll);
        }
        return () => {
          poll?.stop();
          if (poll) {
            refusedPolls.delete(poll);
          }
        };
      }
      joined.set(channel, new Set([listener]));
      queueMicrotask(() => {
        if (joined.get(channel)?.has(listener)) {
          applyResyncRule(listener, Date.now() + 1);
        }
      });
      return () => leave(channel, listener);
    },
    status: () => RealtimeStatus.Open,
    onStatus: () => () => undefined,
  };
  const leave = (channel: string, listener: RealtimeChannelListener) => {
    const subscribers = joined.get(channel);
    subscribers?.delete(listener);
    if (subscribers?.size === 0) {
      joined.delete(channel);
    }
  };
  return {
    port,
    joinRequests,
    joinedChannels: () => joined.size,
    joinedChannelNames: () => [...joined.keys()],
    refusedJoins: () => refused,
    reconnect() {
      const ackedAt = Date.now() + 1;
      for (const subscribers of [...joined.values()]) {
        for (const listener of [...subscribers]) {
          applyResyncRule(listener, ackedAt);
        }
      }
    },
    stop() {
      for (const poll of refusedPolls) {
        poll.stop();
      }
      refusedPolls.clear();
    },
  };
}
