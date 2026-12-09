import { log } from "@repo/observability/log";
import {
  type DrainPayload,
  RealtimeEvent,
} from "@repo/realtime-contract/protocol";
import type { RealtimeServer, RealtimeSocket } from "../edge/socket-server";

export const DrainTrigger = {
  TaskStopping: "task_stopping",
  Sigterm: "sigterm",
} as const;
export type DrainTrigger = (typeof DrainTrigger)[keyof typeof DrainTrigger];

export type DrainOptions = {
  io: RealtimeServer;
  windowMs: number;
  random: () => number;
  flushTelemetry: () => Promise<void>;
  exit: (code: number) => void;
};

export type Drain = {
  isDraining(): boolean;
  start(trigger: DrainTrigger): void;
};

export function createDrain(options: DrainOptions): Drain {
  const { io, windowMs } = options;
  let draining = false;
  let finished = false;
  let sigterm = false;
  let windowTimer: ReturnType<typeof setTimeout> | undefined;

  const exit = () => {
    io.close();
    options.flushTelemetry().finally(() => options.exit(0));
  };

  const finish = () => {
    if (finished) {
      return;
    }
    finished = true;
    clearTimeout(windowTimer);
    const stragglers = [...liveSockets(io).values()];
    log.info("Realtime drain finished", {
      event: DRAIN_FINISHED_EVENT,
      stragglers: stragglers.length,
    });
    if (sigterm) {
      exit();
      return;
    }
    for (const socket of stragglers) {
      socket.conn.close(true);
    }
  };

  const hint = (socket: RealtimeSocket) => {
    const payload: DrainPayload = {
      afterMs: drainDelayMs(options.random, windowMs),
    };
    socket.emit(RealtimeEvent.Drain, payload);
    socket.once("disconnect", () => {
      if (liveSockets(io).size === 0) {
        finish();
      }
    });
  };

  return {
    isDraining: () => draining,
    start(trigger) {
      if (trigger === DrainTrigger.Sigterm && !sigterm) {
        sigterm = true;
        if (finished) {
          exit();
          return;
        }
      }
      if (draining) {
        return;
      }
      draining = true;
      const sockets = [...liveSockets(io).values()];
      log.info("Realtime drain started", {
        event: DRAIN_STARTED_EVENT,
        trigger,
        windowMs,
        connections: sockets.length,
      });
      io.on("connection", (socket) => {
        if (finished) {
          socket.conn.close(true);
          return;
        }
        hint(socket);
      });
      for (const socket of sockets) {
        hint(socket);
      }
      if (sockets.length === 0) {
        finish();
        return;
      }
      windowTimer = setTimeout(finish, windowMs);
    },
  };
}

function drainDelayMs(random: () => number, windowMs: number): number {
  const floorMs =
    MIN_DRAIN_AFTER_MS < windowMs ? MIN_DRAIN_AFTER_MS : windowMs / 2;
  return Math.floor(floorMs + random() * (windowMs - floorMs));
}

export const MIN_DRAIN_AFTER_MS = 11_000;

function liveSockets(io: RealtimeServer) {
  return io.of("/").sockets;
}

export const DRAIN_STARTED_EVENT = "realtime.drain_started";
export const DRAIN_FINISHED_EVENT = "realtime.drain_finished";
