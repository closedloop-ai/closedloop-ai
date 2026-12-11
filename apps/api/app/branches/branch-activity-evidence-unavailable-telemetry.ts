import "server-only";

import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

export const BRANCH_ACTIVITY_EVIDENCE_UNAVAILABLE_EVENT =
  "branch_activity_evidence_unavailable";

const evidenceUnavailableEvent = createThrottledMonitoredEvent();

export const branchActivityEvidenceUnavailableThrottle =
  evidenceUnavailableEvent.throttle;

export function drainBranchActivityEvidenceUnavailable(): void {
  evidenceUnavailableEvent.drainExpired(Date.now());
}

export function reportBranchActivityEvidenceUnavailable(
  organizationId: string,
  fields: { sessionCount: number; errorName: string }
): void {
  evidenceUnavailableEvent.report(
    organizationId,
    {
      event: BRANCH_ACTIVITY_EVIDENCE_UNAVAILABLE_EVENT,
      payload: { organizationId },
    },
    fields
  );
}
