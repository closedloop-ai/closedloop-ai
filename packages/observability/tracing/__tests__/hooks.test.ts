import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteEnvForTest } from "../../__tests__/test-helpers";
import {
  flushSpans,
  isTracingActive,
  resetSpanFlushHook,
  setSpanFlushHook,
} from "../hooks";

function plantHookOnGlobalThis(hook: () => Promise<void>): void {
  (globalThis as Record<symbol, unknown>)[
    Symbol.for("closedloop.observability.spanFlushHook")
  ] = hook;
}

beforeEach(() => {
  resetSpanFlushHook();
});

afterEach(() => {
  resetSpanFlushHook();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function enableTracingEnv(): void {
  deleteEnvForTest(
    "DD_TRACING_DISABLED",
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

describe("cross-bundle hook registration (ISS-6817)", () => {
  it("runs a hook registered on another module instance", async () => {
    vi.resetModules();
    const registrar = await import("../hooks");

    expect(registrar.setSpanFlushHook).not.toBe(setSpanFlushHook);

    const hook = vi.fn(() => Promise.resolve());
    registrar.setSpanFlushHook(hook);

    expect(isTracingActive()).toBe(true);
    await flushSpans();

    expect(hook).toHaveBeenCalledTimes(1);
  });

  it("reaches a hook the real tracer bootstrap registered elsewhere", async () => {
    enableTracingEnv();
    vi.resetModules();
    const provider = await import("../provider");

    try {
      expect(provider.initTracing().enabled).toBe(true);

      expect(isTracingActive()).toBe(true);
      await expect(flushSpans()).resolves.toBeUndefined();
    } finally {
      await provider.resetTracingForTest();
    }
  });

  it("clears the hook for every module instance", async () => {
    vi.resetModules();
    const registrar = await import("../hooks");
    registrar.setSpanFlushHook(() => Promise.resolve());

    registrar.resetSpanFlushHook();

    expect(isTracingActive()).toBe(false);
  });
});

describe("flushSpans", () => {
  it("swallows a rejecting hook rather than failing the caller", async () => {
    setSpanFlushHook(() => Promise.reject(new Error("export failed")));

    await expect(flushSpans()).resolves.toBeUndefined();
  });

  it("treats a non-callable value in the slot as no tracer", async () => {
    (globalThis as Record<symbol, unknown>)[
      Symbol.for("closedloop.observability.spanFlushHook")
    ] = null;

    expect(isTracingActive()).toBe(false);
    await expect(flushSpans()).resolves.toBeUndefined();
  });
});

describe("browser runtimes (ISS-6817)", () => {
  it("ignores a hook planted on globalThis by browser-side code", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../hooks");
    const planted = vi.fn(() => Promise.resolve());
    plantHookOnGlobalThis(planted);

    expect(browserModule.isTracingActive()).toBe(false);
    await browserModule.flushSpans();

    expect(planted).not.toHaveBeenCalled();
  });

  it("still honors a planted hook on the server, so the gate is what differs", async () => {
    vi.resetModules();
    const serverModule = await import("../hooks");
    const planted = vi.fn(() => Promise.resolve());
    plantHookOnGlobalThis(planted);

    expect(serverModule.isTracingActive()).toBe(true);
    await serverModule.flushSpans();

    expect(planted).toHaveBeenCalledTimes(1);
  });

  it("does not write the slot from a browser runtime", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../hooks");

    browserModule.setSpanFlushHook(() => Promise.resolve());

    expect(isTracingActive()).toBe(false);
  });

  it("does not clear the slot from a browser runtime", async () => {
    const planted = vi.fn(() => Promise.resolve());
    plantHookOnGlobalThis(planted);
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../hooks");

    browserModule.resetSpanFlushHook();

    expect(isTracingActive()).toBe(true);
    await flushSpans();
    expect(planted).toHaveBeenCalledTimes(1);
  });
});
