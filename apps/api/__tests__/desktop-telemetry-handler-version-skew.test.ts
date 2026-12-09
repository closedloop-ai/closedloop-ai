import { log } from "@repo/observability/log";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleTelemetryEvent } from "@/lib/desktop-telemetry-handler";
import {
  defaultHandlerContext,
  validDesktopWirePayload,
} from "./utils/desktop-telemetry-fixtures";

describe("handleTelemetryEvent — version-skewed Desktop payloads", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ingests an installed Desktop's retired command category and drops its retired ackLatencyMs", () => {
    const infoSpy = vi.spyOn(log, "info").mockImplementation(() => {});
    const payload = {
      ...validDesktopWirePayload,
      category: "command.timeout",
      diagnostics: { exitCode: 0, ackLatencyMs: 42 },
    };

    const result = handleTelemetryEvent(payload, defaultHandlerContext);

    expect(result.ok).toBe(true);
    const infoCall = infoSpy.mock.calls.find(
      (args) => args[0] === "Desktop telemetry event received"
    );
    expect(infoCall).toBeDefined();
    const meta = infoCall?.[1] as Record<string, unknown>;
    expect(meta.category).toBe("command.timeout");
    expect(meta.diagnostics).toEqual({ exitCode: 0 });
  });
});
