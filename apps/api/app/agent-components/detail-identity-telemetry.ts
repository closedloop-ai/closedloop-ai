import "server-only";

import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

export const DETAIL_IDENTITY_AMBIGUOUS_USAGE_FINGERPRINT_EVENT =
  "agent_components_detail_identity_ambiguous_usage_fingerprint";

const ambiguityEvent = createThrottledMonitoredEvent();

export const detailIdentityAmbiguityThrottle = ambiguityEvent.throttle;

export function reportAmbiguousUsageFingerprint(
  organizationId: string,
  kind: string,
  fields: {
    fingerprint: string;
    matchedKeyCount: number;
  }
): void {
  ambiguityEvent.report(
    `${organizationId}|${kind}`,
    {
      event: DETAIL_IDENTITY_AMBIGUOUS_USAGE_FINGERPRINT_EVENT,
      payload: { organizationId, kind },
    },
    fields
  );
}
