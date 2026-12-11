import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getTraceContext,
  resetTraceContextProvider,
  setTraceContextProvider,
  toLogCorrelationFields,
} from "../trace-context";

const SAMPLE_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const SAMPLE_SPAN_ID = "00f067aa0ba902b7";

beforeEach(() => {
  resetTraceContextProvider();
});

afterEach(() => {
  resetTraceContextProvider();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("getTraceContext", () => {
  it("returns undefined when no provider is registered", () => {
    expect(getTraceContext()).toBeUndefined();
  });

  it("returns the active context once a provider is registered", () => {
    setTraceContextProvider(() => ({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    }));

    expect(getTraceContext()).toEqual({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    });
  });

  it("returns undefined when the registered provider reports no active span", () => {
    setTraceContextProvider(() => undefined);

    expect(getTraceContext()).toBeUndefined();
  });

  it("swallows a throwing provider rather than failing the caller", () => {
    setTraceContextProvider(() => {
      throw new Error("tracer exploded");
    });

    expect(() => getTraceContext()).not.toThrow();
    expect(getTraceContext()).toBeUndefined();
  });

  it("restores the inert default after reset", () => {
    setTraceContextProvider(() => ({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    }));
    resetTraceContextProvider();

    expect(getTraceContext()).toBeUndefined();
  });
});

describe("browser runtimes (ISS-5857)", () => {
  function plantProviderOnGlobalThis(): void {
    (globalThis as Record<symbol, unknown>)[
      Symbol.for("closedloop.observability.traceContextProvider")
    ] = () => ({ traceId: SAMPLE_TRACE_ID, spanId: SAMPLE_SPAN_ID });
  }

  it("ignores a provider planted on globalThis by browser-side code", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../trace-context");
    plantProviderOnGlobalThis();

    expect(browserModule.getTraceContext()).toBeUndefined();
  });

  it("still honors a planted provider on the server, so the gate is what differs", async () => {
    vi.resetModules();
    const serverModule = await import("../trace-context");
    plantProviderOnGlobalThis();

    expect(serverModule.getTraceContext()).toEqual({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    });
  });

  it("does not write the slot from a browser runtime", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../trace-context");
    browserModule.setTraceContextProvider(() => ({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    }));

    expect(getTraceContext()).toBeUndefined();
  });

  it("does not clear the slot from a browser runtime", async () => {
    plantProviderOnGlobalThis();
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../trace-context");

    browserModule.resetTraceContextProvider();

    expect(getTraceContext()).toEqual({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    });
  });
});

describe("toLogCorrelationFields", () => {
  it("maps the span identifiers onto the attributes Datadog joins traces on", () => {
    expect(
      toLogCorrelationFields({
        traceId: SAMPLE_TRACE_ID,
        spanId: SAMPLE_SPAN_ID,
      })
    ).toEqual({
      "dd.trace_id": SAMPLE_TRACE_ID,
      "dd.span_id": SAMPLE_SPAN_ID,
    });
  });
});
