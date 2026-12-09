import { log } from "@repo/observability/log";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleTelemetryEvent } from "@/lib/desktop-telemetry-handler";
import {
  defaultHandlerContext,
  VALID_UUID_A,
  VALID_UUID_B,
  validDesktopWirePayload,
} from "./utils/desktop-telemetry-fixtures";

describe("desktop telemetry loop session id (ISS-9759)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("emits trace.loopSessionId when the desktop sends that key", () => {
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});

    const result = handleTelemetryEvent(
      {
        ...validDesktopWirePayload,
        trace: {
          commandId: "cmd-1",
          operationId: "op-1",
          computeTargetId: validDesktopWirePayload.trace.computeTargetId,
          gatewaySessionId: VALID_UUID_A,
          loopSessionId: VALID_UUID_B,
        },
      },
      defaultHandlerContext
    );

    expect(result.ok).toBe(true);
    expect(traceOf(infoSpy).loopSessionId).toBe(VALID_UUID_B);
  });

  it("still emits trace.loopSessionId for an older build sending sessionId", () => {
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});

    const result = handleTelemetryEvent(
      validDesktopWirePayload,
      defaultHandlerContext
    );

    expect(result.ok).toBe(true);
    expect(traceOf(infoSpy).loopSessionId).toBe(VALID_UUID_B);
  });
});

type LogInfoSpy = { mock: { calls: unknown[][] } };

function traceOf(infoSpy: LogInfoSpy): Record<string, unknown> {
  const call = infoSpy.mock.calls.find(
    (args) => args[0] === "Desktop telemetry event received"
  );
  if (call === undefined) {
    throw new Error(
      'The handler emitted no "Desktop telemetry event received" log, so there is no trace to read a loop session id from.'
    );
  }
  return (call[1] as { trace: Record<string, unknown> }).trace;
}
