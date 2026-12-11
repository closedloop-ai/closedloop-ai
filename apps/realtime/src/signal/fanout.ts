import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { Origin } from "@repo/observability/telemetry/origin";
import { parseChannelAddress } from "@repo/realtime-contract/channels";
import {
  RealtimeEvent,
  type SignalPayload,
} from "@repo/realtime-contract/protocol";
import { parseSignalEnvelope } from "@repo/realtime-contract/signal";
import type { RealtimeServer } from "../edge/socket-server";
import { RealtimeHistogram } from "../telemetry/gauges";
import { FanOutOutcome, recordSignalFanOut } from "../telemetry/spans";

export function createSignalFanOut(
  io: RealtimeServer,
  now: () => number = Date.now
): (payload: string) => void {
  let sampleMinute = -1;
  let samplesThisMinute = 0;
  return (payload) => {
    const parsed = parseSignalEnvelope(payload);
    if (!parsed.success) {
      log.warn("Realtime signal dropped", {
        event: SIGNAL_DROPPED_EVENT,
        reason: parsed.reason,
        bytes: Buffer.byteLength(payload, "utf8"),
      });
      recordSignalFanOut({
        outcome: FanOutOutcome.Dropped,
        reason: parsed.reason,
      });
      return;
    }
    const { c: channel, t: type, d: data, ts, tp } = parsed.envelope;
    const recipients = io.of("/").adapter.rooms.get(channel)?.size ?? 0;
    const signal: SignalPayload = { channel, type, data };
    io.local.to(channel).emit(RealtimeEvent.Signal, signal);
    const deliveredAt = now();
    const emitToDeliveryMs = deliveredAt >= ts ? deliveredAt - ts : undefined;
    recordSignalFanOut({
      outcome:
        recipients > 0 ? FanOutOutcome.Delivered : FanOutOutcome.NoRecipients,
      kind: parseChannelAddress(channel)?.kind,
      type,
      recipients,
      emitToDeliveryMs,
      traceparent: tp,
    });
    const minute = Math.floor(deliveredAt / 60_000);
    if (minute !== sampleMinute) {
      sampleMinute = minute;
      samplesThisMinute = 0;
    }
    if (
      emitToDeliveryMs !== undefined &&
      (recipients > 0 || samplesThisMinute < SIGNAL_DELAY_SAMPLES_PER_MINUTE)
    ) {
      if (recipients === 0) {
        samplesThisMinute += 1;
      }
      emitTelemetryMetric({
        metric: RealtimeHistogram.SignalEmitToDeliveryMs,
        origin: Origin.Realtime,
        value: emitToDeliveryMs,
      });
    }
  };
}

export const SIGNAL_DROPPED_EVENT = "realtime.signal_dropped";

export const SIGNAL_DELAY_SAMPLES_PER_MINUTE = 37;
