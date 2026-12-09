import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteEnvForTest } from "../../__tests__/test-helpers";

vi.mock("@opentelemetry/sdk-trace-node", () => ({
  NodeTracerProvider: class {
    constructor() {
      throw new Error("simulated SDK bootstrap failure");
    }
  },
  BatchSpanProcessor: class {},
  ParentBasedSampler: class {},
  TraceIdRatioBasedSampler: class {},
}));

beforeEach(async () => {
  const { resetSpanFlushHook } = await import("../hooks");
  resetSpanFlushHook();
  const { resetTraceContextProvider } = await import("../../trace-context");
  resetTraceContextProvider();
});

afterEach(async () => {
  const { resetTracingForTest } = await import("../provider");
  await resetTracingForTest();
  const { resetTraceContextProvider } = await import("../../trace-context");
  resetTraceContextProvider();
  vi.unstubAllEnvs();
});

function stubEnabledEnv(): void {
  deleteEnvForTest(
    "DD_TRACING_DISABLED",
    "DD_TRACING_ENABLED",
    "DD_API_KEY",
    "DD_OTLP_TRACES_ENDPOINT",
    "DD_TRACE_SAMPLE_RATE",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_TRACES_HEADERS",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "VERCEL"
  );
  vi.stubEnv("DD_TRACING_ENABLED", "1");
  vi.stubEnv("DD_API_KEY", "dd-test-key");
  vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", "https://otlp.example.test/v1/traces");
}

describe("initTracing when the SDK bootstrap throws", () => {
  it("swallows the failure instead of propagating it to the caller", async () => {
    stubEnabledEnv();
    const { initTracing } = await import("../provider");

    expect(() => initTracing()).not.toThrow();
  });

  it("reports the failure as a disabled reason rather than claiming success", async () => {
    stubEnabledEnv();
    const { initTracing } = await import("../provider");
    const { TracingDisabledReason } = await import("../config");

    expect(initTracing()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.InitFailed,
    });
  });

  it("leaves the logger untraced rather than half-wired", async () => {
    stubEnabledEnv();
    const { initTracing } = await import("../provider");
    const { getTraceContext } = await import("../../trace-context");

    initTracing();

    expect(getTraceContext()).toBeUndefined();
  });

  it("still resolves a flush after the failed bootstrap", async () => {
    stubEnabledEnv();
    const { initTracing } = await import("../provider");
    const { flushSpans, isTracingActive } = await import("../hooks");

    initTracing();

    expect(isTracingActive()).toBe(false);
    await expect(flushSpans()).resolves.toBeUndefined();
  });
});
