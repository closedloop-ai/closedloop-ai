import "server-only";

import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";
import type { DocSyncCallerRefusal } from "./verify-caller";

export const DOC_SYNC_CHANGE_CALLER_REFUSED_EVENT =
  "doc_sync.change_caller_refused";

const refusalEvent = createThrottledMonitoredEvent();

export const docSyncCallerRefusalThrottle = refusalEvent.throttle;

export function reportDocSyncCallerRefusal(reason: DocSyncCallerRefusal): void {
  refusalEvent.report(
    reason,
    { event: DOC_SYNC_CHANGE_CALLER_REFUSED_EVENT, payload: { reason } },
    {}
  );
}
