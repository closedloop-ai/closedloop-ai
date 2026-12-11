import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTraceContextProvider } from "../trace-context";
import { deleteEnvForTest, importModuleWithFetch } from "./test-helpers";

// would be absent on the console path (the Vercel Log Drain's until
// 2026-10-21, ISS-12796) — the same asymmetry that forced

const SAMPLE_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const SAMPLE_SPAN_ID = "00f067aa0ba902b7";

const CROSS_REGISTRY_TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
const CROSS_REGISTRY_SPAN_ID = "b7ad6b7169203331";

type LogModule = typeof import("../log");
type TraceContextModule = typeof import("../trace-context");

beforeEach(() => {
  resetTraceContextProvider();
});

afterEach(() => {
  resetTraceContextProvider();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

async function importLogAndTraceContext(
  fetchMock: ReturnType<typeof vi.fn>
): Promise<{ log: LogModule["log"]; traceContext: TraceContextModule }> {
  const logModule = await importModuleWithFetch(
    fetchMock,
    () => import("../log")
  );
  const traceContext = await import("../trace-context");
  return { log: logModule.log, traceContext };
}

describe("structured console sink (console path)", () => {
  it("stamps the active trace ids onto the emitted JSON line", async () => {
    deleteEnvForTest("DD_API_KEY");
    vi.stubEnv("DD_LOGS_JSON", "1");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const { log, traceContext } = await importLogAndTraceContext(vi.fn());
    traceContext.setTraceContextProvider(() => ({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    }));
    infoSpy.mockClear();

    log.info("request_completed", { path: "/branches" });

    const parsed = JSON.parse(infoSpy.mock.calls[0][0] as string);
    expect(parsed["dd.trace_id"]).toBe(SAMPLE_TRACE_ID);
    expect(parsed["dd.span_id"]).toBe(SAMPLE_SPAN_ID);
    expect(parsed.path).toBe("/branches");
  });

  it("emits no correlation keys at all when nothing is traced", async () => {
    deleteEnvForTest("DD_API_KEY");
    vi.stubEnv("DD_LOGS_JSON", "1");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const { log } = await importLogAndTraceContext(vi.fn());
    infoSpy.mockClear();

    log.info("request_completed", { path: "/branches" });

    const parsed = JSON.parse(infoSpy.mock.calls[0][0] as string);
    expect(parsed).not.toHaveProperty("dd.trace_id");
    expect(parsed).not.toHaveProperty("dd.span_id");
  });

  it("ignores caller-supplied trace ids so meta cannot spoof a trace", async () => {
    deleteEnvForTest("DD_API_KEY");
    vi.stubEnv("DD_LOGS_JSON", "1");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { log, traceContext } = await importLogAndTraceContext(vi.fn());
    traceContext.setTraceContextProvider(() => ({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    }));
    warnSpy.mockClear();

    log.warn("suspicious", {
      "dd.trace_id": "attacker-supplied",
      "dd.span_id": "attacker-supplied",
    });

    const parsed = JSON.parse(warnSpy.mock.calls[0][0] as string);
    expect(parsed["dd.trace_id"]).toBe(SAMPLE_TRACE_ID);
    expect(parsed["dd.span_id"]).toBe(SAMPLE_SPAN_ID);
  });
});

describe("cross-bundle provider registration (ISS-5857)", () => {
  it("reaches a logger that loaded its own copy of trace-context", async () => {
    deleteEnvForTest("DD_API_KEY");
    vi.stubEnv("DD_LOGS_JSON", "1");

    const registrar = await import("../trace-context");

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { log, traceContext: reader } = await importLogAndTraceContext(
      vi.fn()
    );

    expect(reader.setTraceContextProvider).not.toBe(
      registrar.setTraceContextProvider
    );

    registrar.setTraceContextProvider(() => ({
      traceId: CROSS_REGISTRY_TRACE_ID,
      spanId: CROSS_REGISTRY_SPAN_ID,
    }));
    infoSpy.mockClear();

    log.info("request_completed", { path: "/branches" });

    const parsed = JSON.parse(infoSpy.mock.calls[0][0] as string);
    expect(parsed["dd.trace_id"]).toBe(CROSS_REGISTRY_TRACE_ID);
    expect(parsed["dd.span_id"]).toBe(CROSS_REGISTRY_SPAN_ID);
  });
});

describe("agentless Datadog intake sink", () => {
  it("carries the trace ids in the flushed intake payload", async () => {
    vi.stubEnv("DD_API_KEY", "dd-test-key");
    vi.stubEnv("DD_SITE", "datadoghq.com");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });

    const { log, traceContext } = await importLogAndTraceContext(fetchMock);
    traceContext.setTraceContextProvider(() => ({
      traceId: SAMPLE_TRACE_ID,
      spanId: SAMPLE_SPAN_ID,
    }));

    log.info("request_completed", { path: "/branches" });
    await log.flush();

    const entries = JSON.parse(
      fetchMock.mock.calls[0][1].body as string
    ) as Record<string, unknown>[];
    const entry = entries.find(
      (candidate) => candidate.message === "request_completed"
    );
    expect(entry).toBeDefined();
    expect(entry?.["dd.trace_id"]).toBe(SAMPLE_TRACE_ID);
    expect(entry?.["dd.span_id"]).toBe(SAMPLE_SPAN_ID);
  });
});
