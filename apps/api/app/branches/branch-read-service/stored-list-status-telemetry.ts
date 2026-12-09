import "server-only";

import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

export const BRANCH_LIST_STORED_STATUS_INVALID_EVENT =
  "branch_list_stored_status_invalid";

const invalidStoredStatusEvent = createThrottledMonitoredEvent();

export const branchListStoredStatusInvalidThrottle =
  invalidStoredStatusEvent.throttle;

export function reportInvalidStoredListStatus(
  organizationId: string,
  branchId: string,
  listStatus: string
): void {
  invalidStoredStatusEvent.report(
    organizationId,
    {
      event: BRANCH_LIST_STORED_STATUS_INVALID_EVENT,
      payload: { organizationId },
    },
    { branchId, listStatus }
  );
}
