import { withDeadline } from "@repo/http-service/deadline";
import { describeCause } from "@repo/http-service/describe-cause";
import { log } from "@repo/observability/log";
import {
  type BusMessage,
  BusOp,
  busMessageSchema,
  REALTIME_BUS_CHANNEL,
} from "@repo/realtime-contract/internal";
import type { Revocations } from "@repo/realtime-contract/revocations";
import type { RealtimeServer } from "../edge/socket-server";
import { Dependency, type Readiness } from "../lifecycle/readiness";
import { LISTEN_STABLE_MS } from "../signal/listener";
import { resyncAllRecorded } from "../signal/runtime";
import { ResyncCause } from "../telemetry/spans";
import { applyBusMessage, applyRevocation } from "./apply";
import {
  appendRevocation,
  type RevocationLogClient,
  readRevocations,
} from "./revocation-log";
import { joinRevokeRooms } from "./revoke-rooms";

export type BusPublisherClient = RevocationLogClient & {
  publish(channel: string, message: string): Promise<number>;
};

export type BusSubscriberClient = {
  readonly status: string;
  subscribe(channel: string): Promise<unknown>;
  on(event: "ready" | "close", listener: () => void): unknown;
  on(
    event: "message",
    listener: (channel: string, message: string) => void
  ): unknown;
  disconnect(): void;
};

export type RealtimeBus = {
  publish(message: BusMessage): Promise<void>;
  start(io: RealtimeServer): { stop(): Promise<void> };
};

export type RealtimeBusOptions = {
  publisher: BusPublisherClient;
  subscriber: BusSubscriberClient;
  readiness: Readiness;
  revocations: Revocations;
  now?: () => number;
};

export function createRealtimeBus(options: RealtimeBusOptions): RealtimeBus {
  const { publisher, subscriber, readiness, revocations } = options;
  const now = options.now ?? Date.now;
  return {
    async publish(message) {
      const sent =
        message.op === BusOp.Revoke
          ? appendRevocation(publisher, {
              target: message.target,
              at: now(),
            }).then(() => publishOnBus(publisher, message))
          : publishOnBus(publisher, message);
      await withDeadline(sent, BUS_PUBLISH_TIMEOUT_MS);
    },
    start(io) {
      let stopped = false;
      let generation = 0;
      let everSubscribed = false;
      let resyncOwed = false;
      let replayTimer: ReturnType<typeof setTimeout> | undefined;
      let resyncWindow: ReturnType<typeof setTimeout> | undefined;
      const cancelReplay = (): void => {
        clearTimeout(replayTimer);
        replayTimer = undefined;
      };
      const isCurrent = (started: number): boolean =>
        !stopped && started === generation;
      const sendResync = (): void => {
        resyncOwed = false;
        resyncAllRecorded(io, ResyncCause.BusResumed);
        resyncWindow = setTimeout(endResyncWindow, LISTEN_STABLE_MS);
      };
      const endResyncWindow = (): void => {
        resyncWindow = undefined;
        if (resyncOwed) {
          sendResync();
        }
      };
      const replay = (started: number): void => {
        cancelReplay();
        withDeadline(
          readRevocations(publisher, now()),
          BUS_PUBLISH_TIMEOUT_MS
        ).then(
          (missed) => {
            if (!isCurrent(started)) {
              return;
            }
            for (const revocation of missed) {
              applyRevocation(io, revocations, revocation);
            }
            if (resyncOwed && resyncWindow === undefined) {
              sendResync();
            }
            readiness.markUp(Dependency.Bus);
          },
          (error: unknown) => {
            if (!isCurrent(started)) {
              return;
            }
            readiness.markDown(Dependency.Bus, describeCause(error));
            replayTimer = setTimeout(
              () => replay(started),
              BUS_REPLAY_RETRY_MS
            );
          }
        );
      };
      const subscribe = (): void => {
        generation += 1;
        const started = generation;
        subscriber.subscribe(REALTIME_BUS_CHANNEL).then(
          () => {
            resyncOwed ||= everSubscribed;
            everSubscribed = true;
            if (isCurrent(started)) {
              replay(started);
            }
          },
          (error: unknown) => {
            readiness.markDown(Dependency.Bus, describeCause(error));
          }
        );
      };
      joinRevokeRooms(io);
      subscriber.on("ready", subscribe);
      subscriber.on("close", () => {
        generation += 1;
        cancelReplay();
        if (!stopped) {
          readiness.markDown(Dependency.Bus, BUS_CONNECTION_CLOSED);
        }
      });
      subscriber.on("message", (channel, raw) => {
        if (channel === REALTIME_BUS_CHANNEL) {
          applyRawBusMessage(io, raw, revocations, now);
        }
      });
      if (subscriber.status === REDIS_READY_STATUS) {
        subscribe();
      }
      return {
        stop: () => {
          stopped = true;
          cancelReplay();
          clearTimeout(resyncWindow);
          resyncWindow = undefined;
          subscriber.disconnect();
          return Promise.resolve();
        },
      };
    },
  };
}

function publishOnBus(
  publisher: BusPublisherClient,
  message: BusMessage
): Promise<number> {
  return publisher.publish(REALTIME_BUS_CHANNEL, JSON.stringify(message));
}

function applyRawBusMessage(
  io: RealtimeServer,
  raw: string,
  revocations: Revocations,
  now: () => number
): void {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = undefined;
  }
  const parsed = busMessageSchema.safeParse(json);
  if (!parsed.success) {
    log.warn("Realtime bus message dropped", {
      event: BUS_MESSAGE_DROPPED_EVENT,
      bytes: Buffer.byteLength(raw, "utf8"),
    });
    return;
  }
  applyBusMessage(io, parsed.data, revocations, now);
}

const REDIS_READY_STATUS = "ready";
const BUS_CONNECTION_CLOSED = "connection_closed";
export const BUS_PUBLISH_TIMEOUT_MS = 2000;
export const BUS_REPLAY_RETRY_MS = 500;

export const BUS_MESSAGE_DROPPED_EVENT = "realtime.bus_message_dropped";
