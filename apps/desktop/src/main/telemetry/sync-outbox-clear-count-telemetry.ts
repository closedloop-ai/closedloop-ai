import { Observability } from "./observability.js";
import { canDeliverTelemetry } from "./telemetry-delivery-readiness.js";
import type {
  TelemetryCategory,
  TelemetryTraceContext,
} from "./telemetry-protocol.js";

export const MALFORMED_OUTBOX_CLEAR_COUNT_CATEGORY: TelemetryCategory =
  "sync.outbox_clear_count.invalid";

const MALFORMED_CLEAR_COUNT_MESSAGE =
  "A durable agent-session outbox clear reported a deletedRowCount its own boundary schema rejects, so the rows-cleared burn-down count was omitted for reasons that are not version skew. Suspect db-host IPC corruption or a producer defect; the sourceKey and acked-id count are in the desktop-local log.";

let reported = false;

export function reportMalformedOutboxClearCount(): void {
  if (reported) {
    return;
  }
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: MALFORMED_OUTBOX_CLEAR_COUNT_CATEGORY,
    message: MALFORMED_CLEAR_COUNT_MESSAGE,
    trace,
  });
  if (canDeliverTelemetry()) {
    reported = true;
  }
}
