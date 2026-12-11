import "server-only";

import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";
import type { BranchAnalyticsRollupUnavailableReason } from "./branch-analytics-rollup-contract";

export const BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT =
  "branch_analytics_rollup_unavailable";

const rollupUnavailableEvent = createThrottledMonitoredEvent();

export const branchAnalyticsRollupUnavailableThrottle =
  rollupUnavailableEvent.throttle;

export type BranchAnalyticsRollupUnavailableFields = {
  sessionCount: number;
  windowed: boolean;
  lagSeconds?: number;
  asOfAgeMs?: number;
};

export function drainBranchAnalyticsRollupUnavailable(): void {
  rollupUnavailableEvent.drainExpired(Date.now());
}

export function reportBranchAnalyticsRollupUnavailable(
  organizationId: string,
  unavailableReason: BranchAnalyticsRollupUnavailableReason,
  fields: BranchAnalyticsRollupUnavailableFields
): void {
  rollupUnavailableEvent.report(
    `${organizationId}|${unavailableReason}`,
    {
      event: BRANCH_ANALYTICS_ROLLUP_UNAVAILABLE_EVENT,
      payload: { organizationId, unavailableReason },
    },
    fields
  );
}
