import type { Server as HttpServer } from "node:http";
import { withDeadline } from "@repo/http-service/deadline";
import type { Revocations } from "@repo/realtime-contract/revocations";
import { deliveryClassRuntimes } from "./classes/registry";
import type { ConnectionAdmitter } from "./edge/admission";
import { attachEdge } from "./edge/connection";
import {
  createRealtimeSocketServer,
  type RealtimeServer,
} from "./edge/socket-server";
import type { RealtimeEnv } from "./env";
import { createDrain, type Drain, type DrainOptions } from "./lifecycle/drain";
import type { SignalListener } from "./signal/listener";

export type RealtimeServiceConfig = Pick<
  RealtimeEnv,
  "tokenPublicKeys" | "pingTimeoutMs" | "allowedOrigins" | "drainWindowMs"
>;

export type RealtimeServiceDeps = Pick<
  DrainOptions,
  "random" | "flushTelemetry" | "exit"
> & {
  admitter?: ConnectionAdmitter;
  revocations: Revocations;
  startSignals?: (io: RealtimeServer) => SignalListener | undefined;
  startBus?: (io: RealtimeServer) => { stop(): Promise<void> };
};

export type RealtimeService = {
  io: RealtimeServer;
  drain: Drain;
  shutdown: () => Promise<void>;
};

export function composeRealtimeService(
  httpServer: HttpServer,
  config: RealtimeServiceConfig,
  deps: RealtimeServiceDeps
): RealtimeService {
  const io = createRealtimeSocketServer(httpServer, {
    pingTimeoutMs: config.pingTimeoutMs,
    allowedOrigins: config.allowedOrigins,
  });
  const {
    admitter,
    revocations,
    startSignals,
    startBus,
    flushTelemetry,
    ...drainDeps
  } = deps;
  let listener: SignalListener | undefined;
  let bus: { stop(): Promise<void> } | undefined;
  const shutdown = async (): Promise<void> => {
    await withDeadline(
      Promise.all([listener?.stop(), bus?.stop()]),
      LISTENER_STOP_TIMEOUT_MS
    ).catch(() => undefined);
    await flushTelemetry();
  };
  const drain = createDrain({
    io,
    windowMs: config.drainWindowMs,
    ...drainDeps,
    flushTelemetry: shutdown,
  });
  attachEdge(io, {
    tokenKeys: { publicKeys: config.tokenPublicKeys },
    isDraining: drain.isDraining,
    admitter,
    revocations,
  });
  for (const runtime of deliveryClassRuntimes()) {
    runtime.start(io);
  }
  listener = startSignals?.(io);
  bus = startBus?.(io);
  return { io, drain, shutdown };
}

export const LISTENER_STOP_TIMEOUT_MS = 2000;
