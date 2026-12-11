import { describe, expect, it } from "vitest";
import {
  isKeylessTelemetrySignal,
  KeylessTelemetryRejectionReason,
  KeylessTelemetrySignal,
  keylessTelemetrySignalPath,
} from "../keyless-telemetry";

describe("keyless telemetry contract constants", () => {
  it("enumerates the closed rejection reasons", () => {
    expect(Object.values(KeylessTelemetryRejectionReason)).toEqual(
      expect.arrayContaining([
        "invalid_request",
        "invalid_session",
        "rate_limited",
        "at_capacity",
        "payload_too_large",
        "unsupported_signal",
        "invalid_content_type",
        "request_timeout",
        "collector_unavailable",
        "otlp_rejected",
      ])
    );
  });
});

describe("signal classification", () => {
  it("accepts the three OTLP signals and rejects anything else", () => {
    expect(isKeylessTelemetrySignal("traces")).toBe(true);
    expect(isKeylessTelemetrySignal("metrics")).toBe(true);
    expect(isKeylessTelemetrySignal("logs")).toBe(true);
    expect(isKeylessTelemetrySignal("profiles")).toBe(false);
    expect(isKeylessTelemetrySignal("")).toBe(false);
    expect(isKeylessTelemetrySignal(7)).toBe(false);
  });

  it("maps each signal to its /v1 collector path", () => {
    expect(keylessTelemetrySignalPath(KeylessTelemetrySignal.Traces)).toBe(
      "/v1/traces"
    );
    expect(keylessTelemetrySignalPath(KeylessTelemetrySignal.Metrics)).toBe(
      "/v1/metrics"
    );
    expect(keylessTelemetrySignalPath(KeylessTelemetrySignal.Logs)).toBe(
      "/v1/logs"
    );
  });
});
