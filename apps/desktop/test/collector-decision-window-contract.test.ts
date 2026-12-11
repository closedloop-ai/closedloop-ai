import { CollectorTailSamplingPolicy } from "@closedloop-ai/telemetry-contract/collector-tail-sampling-policy";
import { describe, expect, it } from "vitest";
import { DESKTOP_ACTIVITY_ROOT_MAX_AGE_MS } from "../src/main/telemetry/app-otel-runtime.js";

const EXPORT_SLACK_MS = 10_000;

describe("collector decision window vs the desktop activity-window cap", () => {
  it("buffers a full activity window plus export slack", () => {
    const decisionWindowMs =
      CollectorTailSamplingPolicy.decisionWaitSeconds * 1000;
    expect(decisionWindowMs).toBeGreaterThan(DESKTOP_ACTIVITY_ROOT_MAX_AGE_MS);
    expect(decisionWindowMs - DESKTOP_ACTIVITY_ROOT_MAX_AGE_MS).toBe(
      EXPORT_SLACK_MS
    );
  });

  it("leaves keep-slow inside the window it can actually accumulate", () => {
    expect(
      CollectorTailSamplingPolicy.slowTraceLatencyThresholdMs
    ).toBeLessThan(CollectorTailSamplingPolicy.decisionWaitSeconds * 1000);
    expect(
      CollectorTailSamplingPolicy.slowTraceLatencyThresholdMs
    ).toBeLessThan(DESKTOP_ACTIVITY_ROOT_MAX_AGE_MS);
  });
});
