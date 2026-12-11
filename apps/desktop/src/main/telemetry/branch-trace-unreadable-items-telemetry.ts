import { Observability } from "./observability.js";
import { canDeliverTelemetry } from "./telemetry-delivery-readiness.js";
import type {
  TelemetryCategory,
  TelemetryTraceContext,
} from "./telemetry-protocol.js";

export const BRANCH_TRACE_ITEMS_UNREADABLE_CATEGORY: TelemetryCategory =
  "branch_trace.items_unreadable";

const BRANCH_TRACE_ITEMS_UNREADABLE_MESSAGE =
  "A locally synchronized Session produced trace items the merged-trace contract refused, so the served branch trace is a subset of what was built. Suspect a local collector or projection writing an unparseable extent; the branch and Session are visible in the desktop UI's own drop count.";

let reported = false;

export function reportBranchTraceItemsUnreadable(
  unreadableSessionCount: number
): void {
  if (unreadableSessionCount <= 0 || reported) {
    return;
  }
  const trace: TelemetryTraceContext = {};
  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: BRANCH_TRACE_ITEMS_UNREADABLE_CATEGORY,
    message: BRANCH_TRACE_ITEMS_UNREADABLE_MESSAGE,
    trace,
  });
  if (canDeliverTelemetry()) {
    reported = true;
  }
}

export function resetBranchTraceItemsUnreadableReport(): void {
  reported = false;
}
