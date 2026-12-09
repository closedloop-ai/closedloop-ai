import { context, TraceFlags, trace } from "@opentelemetry/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getTraceContext,
  resetTraceContextProvider,
} from "../../trace-context";
import { TracingDisabledReason } from "../config";
import { flushSpans, isTracingActive, resetSpanFlushHook } from "../hooks";
import { initTracing, resetTracingForTest } from "../provider";
import { clearTracingEnv, stubEnabledTracingEnv } from "./tracing-env";

const SAMPLED_OUT_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const SAMPLED_OUT_SPAN_ID = "00f067aa0ba902b7";

beforeEach(() => {
  resetSpanFlushHook();
  resetTraceContextProvider();
});

afterEach(async () => {
  await resetTracingForTest();
  resetTraceContextProvider();
  vi.unstubAllEnvs();
});

describe("initTracing", () => {
  it("stays inert on an undeployed runtime and reports why", () => {
    clearTracingEnv();

    const result = initTracing();

    expect(result).toEqual({
      enabled: false,
      reason: TracingDisabledReason.NotDeployed,
    });
  });

  it("leaves the logger's trace-context provider untouched when disabled", () => {
    clearTracingEnv();

    initTracing();

    expect(getTraceContext()).toBeUndefined();
  });

  it("does not throw when the kill switch is set", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACING_DISABLED", "1");

    expect(() => initTracing()).not.toThrow();
    expect(initTracing()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.ExplicitlyDisabled,
    });
  });

  it("registers a live trace-context provider once enabled", () => {
    stubEnabledTracingEnv();

    const result = initTracing();

    expect(result.enabled).toBe(true);
    expect(isTracingActive()).toBe(true);
    expect(getTraceContext()).toBeUndefined();
  });

  it("does not stamp trace ids for a sampled-out span", () => {
    stubEnabledTracingEnv();
    initTracing();

    const sampledOut = trace.wrapSpanContext({
      traceId: SAMPLED_OUT_TRACE_ID,
      spanId: SAMPLED_OUT_SPAN_ID,
      traceFlags: TraceFlags.NONE,
    });

    const stamped = context.with(
      trace.setSpan(context.active(), sampledOut),
      () => getTraceContext()
    );

    expect(stamped).toBeUndefined();
  });

  it("returns the first outcome on repeat calls rather than re-reading the env", () => {
    clearTracingEnv();

    const first = initTracing();
    vi.stubEnv("DD_TRACING_ENABLED", "1");
    vi.stubEnv("DD_API_KEY", "dd-test-key");
    vi.stubEnv(
      "DD_OTLP_TRACES_ENDPOINT",
      "https://otlp.example.test/v1/traces"
    );

    expect(initTracing()).toEqual(first);
    expect(isTracingActive()).toBe(false);
  });
});

describe("flushSpans", () => {
  it("resolves without a tracer rather than rejecting", async () => {
    clearTracingEnv();
    initTracing();

    await expect(flushSpans()).resolves.toBeUndefined();
  });

  it("resolves when never initialised at all", async () => {
    await expect(flushSpans()).resolves.toBeUndefined();
  });
});
