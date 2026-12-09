import { Observability } from "./observability.js";
import type {
  HarnessResultEnvelopeDropReason,
  TelemetryTraceContext,
} from "./telemetry-protocol.js";

export function reportHarnessResultEnvelopesDropped(input: {
  reason: HarnessResultEnvelopeDropReason;
  count: number;
}): void {
  if (input.count <= 0) {
    return;
  }
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "cost.harness_result_envelopes_dropped",
    message: `Dropped ${input.count} persisted harness result envelope(s) that failed validation (${input.reason}). The authoritative cost those runs carried is no longer recoverable.`,
    trace,
    diagnostics: {
      harnessResultEnvelopesDropped: {
        reason: input.reason,
        count: input.count,
      },
    },
  });
}
