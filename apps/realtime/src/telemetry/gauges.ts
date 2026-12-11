import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { Origin } from "@repo/observability/telemetry/origin";

export const RealtimeGauge = {
  LiveConnections: "realtime_live_connections",
  Degraded: "realtime_degraded",
} as const;

export const RealtimeCount = {
  Resyncs: "realtime_resyncs",
} as const;

export const RealtimeHistogram = {
  SignalEmitToDeliveryMs: "realtime_signal_emit_to_delivery_ms",
} as const;

export type GaugeSources = {
  liveConnections: () => number;
  degraded: () => boolean;
};

export function startGaugeReporter(
  sources: GaugeSources,
  intervalMs = GAUGE_INTERVAL_MS
): () => void {
  const report = () => {
    emitTelemetryMetric({
      metric: RealtimeGauge.LiveConnections,
      origin: Origin.Realtime,
      value: sources.liveConnections(),
    });
    emitTelemetryMetric({
      metric: RealtimeGauge.Degraded,
      origin: Origin.Realtime,
      value: sources.degraded() ? 1 : 0,
    });
  };
  report();
  const timer = setInterval(report, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

const GAUGE_INTERVAL_MS = 10_000;
