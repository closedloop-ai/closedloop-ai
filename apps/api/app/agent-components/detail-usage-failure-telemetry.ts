import "server-only";

import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

export const DetailUsageAggregateFailedEvent = {
  SeenBounds: "agent_components_detail_seen_bounds_aggregate_failed",
  Totals: "agent_components_detail_usage_totals_aggregate_failed",
} as const;
export type DetailUsageAggregateFailedEvent =
  (typeof DetailUsageAggregateFailedEvent)[keyof typeof DetailUsageAggregateFailedEvent];

const aggregateFailureEvent = createThrottledMonitoredEvent();

export const detailUsageAggregateFailureThrottle =
  aggregateFailureEvent.throttle;

export function reportDetailUsageAggregateFailure(
  event: DetailUsageAggregateFailedEvent,
  organizationId: string,
  fields: Record<string, unknown>
): void {
  aggregateFailureEvent.report(
    `${organizationId}|${event}`,
    { event, payload: { organizationId } },
    fields
  );
}
