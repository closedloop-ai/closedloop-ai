import { tolerantDesktopTelemetryValue } from "./tolerant-desktop-value";

export const CollectorRecordsDroppedReason = {
  UnreadableTimestamp: "unreadable_timestamp",
  SessionResponseBudget: "session_response_budget",
  TokenSeriesResponseBudget: "token_series_response_budget",
  ComponentUsagePayloadBudget: "component_usage_payload_budget",
  GenAiRequestRefused: "gen_ai_request_refused",
  Unknown: "unknown",
} as const;

export type CollectorRecordsDroppedReason =
  (typeof CollectorRecordsDroppedReason)[keyof typeof CollectorRecordsDroppedReason];

export const COLLECTOR_RECORDS_DROPPED_REASON = tolerantDesktopTelemetryValue(
  CollectorRecordsDroppedReason
);
