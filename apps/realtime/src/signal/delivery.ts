import { log } from "@repo/observability/log";
import type { RealtimeServer } from "../edge/socket-server";
import { Dependency, type Readiness } from "../lifecycle/readiness";
import { ResyncCause } from "../telemetry/spans";
import { createSignalFanOut } from "./fanout";
import type { ListenOnlyClient } from "./listen-only-client";
import { type SignalListener, startSignalListener } from "./listener";
import type { ListenerConnectionConfig } from "./listener-config";
import { listenerClientFactory } from "./pg-connection";
import { resyncAllRecorded } from "./runtime";

export function startSignalDelivery(
  io: RealtimeServer,
  readiness: Readiness,
  openClient: () => ListenOnlyClient,
  random?: () => number
): SignalListener {
  return startSignalListener({
    openClient,
    onSignal: createSignalFanOut(io),
    onListening: (resumed) => {
      readiness.markUp(Dependency.Listener);
      if (resumed) {
        resyncAllRecorded(io, ResyncCause.ListenResumed);
      }
    },
    onLost: (cause) => readiness.markDown(Dependency.Listener, cause),
    random,
  });
}

export function startConfiguredSignalDelivery(
  io: RealtimeServer,
  readiness: Readiness,
  config: ListenerConnectionConfig | undefined
): SignalListener | undefined {
  if (config) {
    return startSignalDelivery(io, readiness, listenerClientFactory(config));
  }
  log.error("Realtime LISTEN connection is not configured; never ready", {
    event: LISTENER_UNCONFIGURED_EVENT,
  });
  return undefined;
}

export const LISTENER_UNCONFIGURED_EVENT = "realtime.listener_unconfigured";
