import { describe, expect, it } from "vitest";
import {
  buildAnalyticsSessionRecord,
  buildPersistedEvent,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { aggregateByTool } from "./analytics-aggregation";

function sessionOneRows() {
  return [
    buildPersistedEvent({ externalEventId: "e1", toolName: "Read" }),
    buildPersistedEvent({
      externalEventId: "e2",
      toolName: "Read",
      eventType: "tool_failure",
    }),
    buildPersistedEvent({ externalEventId: "e3", toolName: "Bash" }),
  ];
}

describe("aggregateByTool over persisted event rows", () => {
  it("folds persisted event rows into the tool breakdown instead of collapsing to an empty population", () => {
    const breakdown = aggregateByTool([
      buildAnalyticsSessionRecord(1, { events: sessionOneRows() }),
      buildAnalyticsSessionRecord(2, {
        events: [buildPersistedEvent({ externalEventId: "e4" })],
      }),
    ]);

    expect(breakdown).toEqual([
      {
        toolName: "Read",
        invocationCount: 3,
        errorCount: 1,
        sessionCount: 2,
      },
      {
        toolName: "Bash",
        invocationCount: 1,
        errorCount: 0,
        sessionCount: 1,
      },
    ]);
  });

  it("excludes rows carrying no tool name without inventing a phantom entry", () => {
    const breakdown = aggregateByTool([
      buildAnalyticsSessionRecord(1, {
        events: [
          buildPersistedEvent({ externalEventId: "e1", toolName: "Read" }),
          buildPersistedEvent({
            externalEventId: "e2",
            toolName: null,
            eventType: "session_started",
          }),
          buildPersistedEvent({ externalEventId: "e3", toolName: "" }),
        ],
      }),
      buildAnalyticsSessionRecord(2, { events: [] }),
    ]);

    expect(breakdown).toEqual([
      {
        toolName: "Read",
        invocationCount: 1,
        errorCount: 0,
        sessionCount: 1,
      },
    ]);
  });

  it("does not let a non-tool error row inflate any tool error count", () => {
    const breakdown = aggregateByTool([
      buildAnalyticsSessionRecord(1, {
        events: [
          buildPersistedEvent({ externalEventId: "e1", toolName: "Read" }),
          buildPersistedEvent({ externalEventId: "e2", toolName: "Read" }),
          buildPersistedEvent({
            externalEventId: "e3",
            toolName: null,
            eventType: "session_error",
          }),
        ],
      }),
    ]);

    expect(breakdown).toEqual([
      {
        toolName: "Read",
        invocationCount: 2,
        errorCount: 0,
        sessionCount: 1,
      },
    ]);
  });
});
