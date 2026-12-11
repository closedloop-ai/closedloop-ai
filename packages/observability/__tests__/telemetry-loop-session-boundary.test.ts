import { describe, expect, it } from "vitest";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const GATEWAY_SESSION_ID = "166e7770-fd87-49aa-a09b-a91cd2c404c8";
const LOOP_SESSION_ID = "85c4e16f-43d1-4422-b017-e9a2b7073c15";
const OLDER_SPELLING_SESSION_ID = "019d271f-12d1-73ae-924b-479c5f3f2395";

function desktopWireEvent(trace: Record<string, unknown>) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.JobStarted,
    severity: "info",
    timestamp: "2026-09-08T00:00:00.000Z",
    trace: {
      commandId: "cmd-1",
      operationId: "op-1",
      computeTargetId: "019d271f-12d1-73ae-924b-479c5f3f2395",
      gatewaySessionId: GATEWAY_SESSION_ID,
      ...trace,
    },
  };
}

describe("loop session id survives telemetry ingest (ISS-9759)", () => {
  it("carries the loopSessionId the desktop actually emits", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({ loopSessionId: LOOP_SESSION_ID })
    );

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.trace.loopSessionId).toBe(
      LOOP_SESSION_ID
    );
  });

  it("still maps an older build's sessionId onto loopSessionId", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({ sessionId: OLDER_SPELLING_SESSION_ID })
    );

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.trace.loopSessionId).toBe(
      OLDER_SPELLING_SESSION_ID
    );
  });

  it("drops a malformed loopSessionId without rejecting the event", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({ loopSessionId: "not-a-uuid" })
    );

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.trace.loopSessionId).toBeUndefined();
    expect(parsed.success && parsed.data.trace.commandId).toBe("cmd-1");
  });

  it("falls back to sessionId when loopSessionId is malformed", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({
        loopSessionId: "not-a-uuid",
        sessionId: OLDER_SPELLING_SESSION_ID,
      })
    );

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.trace.loopSessionId).toBe(
      OLDER_SPELLING_SESSION_ID
    );
  });

  it("prefers loopSessionId when a payload carries both spellings", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({
        loopSessionId: LOOP_SESSION_ID,
        sessionId: OLDER_SPELLING_SESSION_ID,
      })
    );

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.trace.loopSessionId).toBe(
      LOOP_SESSION_ID
    );
  });
});
