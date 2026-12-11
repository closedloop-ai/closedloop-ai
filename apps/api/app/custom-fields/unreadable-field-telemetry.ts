import "server-only";

import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import { unknownEnumValueLine } from "@/lib/db-utils";
import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

export const CUSTOM_FIELD_UNREADABLE_OMITTED_EVENT =
  "custom_field_unreadable_omitted";

const unreadableFieldEvent = createThrottledMonitoredEvent();

export const customFieldUnreadableThrottle = unreadableFieldEvent.throttle;

export function reportUnreadableCustomField(
  organizationId: string,
  customFieldId: string,
  error: Error
): void {
  unreadableFieldEvent.report(
    `${organizationId}|${customFieldId}`,
    {
      event: CUSTOM_FIELD_UNREADABLE_OMITTED_EVENT,
      payload: {
        organizationId,
        customFieldId,
        reason: CustomFieldQueryRejection.UnsupportedFieldType,
      },
    },
    { enumReadError: unknownEnumValueLine(error) }
  );
}
