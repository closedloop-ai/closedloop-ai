import { Observability } from "./observability.js";
import {
  CollectorRecordsDroppedReason,
  type TelemetryTraceContext,
} from "./telemetry-protocol.js";

export function reportCollectorRecordsDropped(input: {
  reason: CollectorRecordsDroppedReason;
  count: number;
}): void {
  if (input.count <= 0) {
    return;
  }
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "collector.records_dropped",
    message:
      `Dropped ${input.count} record(s) already read (${input.reason}). ` +
      RECORD_FATE_BY_REASON[input.reason],
    trace,
    diagnostics: {
      collectorRecordsDropped: { reason: input.reason, count: input.count },
    },
  });
}

const RECORD_FATE_BY_REASON: Record<CollectorRecordsDroppedReason, string> = {
  [CollectorRecordsDroppedReason.UnreadableTimestamp]:
    "That data does not exist locally or upstream.",
  [CollectorRecordsDroppedReason.SessionResponseBudget]:
    "That data does not exist locally or upstream.",
  [CollectorRecordsDroppedReason.TokenSeriesResponseBudget]:
    "That data does not exist locally or upstream.",
  [CollectorRecordsDroppedReason.ComponentUsagePayloadBudget]:
    "Those rows remain in the local store and will never reach the cloud.",
  [CollectorRecordsDroppedReason.GenAiRequestRefused]:
    "The requests remain in the local store; their GenAI spans were never sent.",
};
