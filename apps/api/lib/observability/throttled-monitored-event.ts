import "server-only";

import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "./fixed-window-emission-throttle";

type MonitoredEventContext = {
  event: string;
  payload: Record<string, unknown>;
};

export type ThrottledMonitoredEvent = {
  report(
    throttleKey: string,
    context: MonitoredEventContext,
    fields: Record<string, unknown>
  ): void;
  drainExpired(now: number): void;
  throttle: FixedWindowEmissionThrottle<MonitoredEventContext>;
};

export function createThrottledMonitoredEvent(
  level: "error" | "warn" = "error"
): ThrottledMonitoredEvent {
  const emitRollup = (
    context: MonitoredEventContext,
    occurrences: number,
    flushedBy: EmissionRollupCause
  ) => {
    log[level](context.event, {
      ...context.payload,
      occurrences,
      aggregated: true,
      flushedBy,
    });
  };
  const throttle = new FixedWindowEmissionThrottle<MonitoredEventContext>({
    onFlush: emitRollup,
  });
  return {
    throttle,
    drainExpired(now) {
      throttle.drainExpired(now);
    },
    report(throttleKey, context, fields) {
      const decision = throttle.record(throttleKey, context, Date.now());
      if (decision.flushedSuppressedCount > 0) {
        emitRollup(
          context,
          decision.flushedSuppressedCount,
          EmissionRollupCause.Window
        );
      }
      if (decision.emit) {
        log[level](context.event, {
          ...fields,
          ...context.payload,
          occurrences: 1,
        });
      }
    },
  };
}
