import type { SessionTraceSyncInput } from "../src/main/database/session-trace.js";

export function baseSessionTraceInput(
  overrides: Partial<SessionTraceSyncInput>
): SessionTraceSyncInput {
  return {
    startedAt: "2026-06-07T12:00:00.000Z",
    updatedAt: "2026-06-07T12:05:00.000Z",
    endedAt: null,
    metadata: null,
    artifactLinkBranch: null,
    events: [],
    timelineRows: [],
    tokenEvents: [],
    localPullRequests: [],
    ...overrides,
  };
}

export function traceTimelineRow(
  createdAt: string,
  eventType = "ToolUse"
): SessionTraceSyncInput["timelineRows"][number] {
  return {
    eventType,
    toolName: "bash",
    createdAt,
    label: "bash",
  };
}

export function traceTokenEvent(
  createdAt: string
): SessionTraceSyncInput["tokenEvents"][number] {
  return {
    model: "opus",
    created_at: createdAt,
    input_tokens: 10,
    output_tokens: 10,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_usd_estimated: null,
    input_cost_usd_estimated: null,
    output_cost_usd_estimated: null,
    cache_read_cost_usd_estimated: null,
    cache_creation_cost_usd_estimated: null,
  };
}
