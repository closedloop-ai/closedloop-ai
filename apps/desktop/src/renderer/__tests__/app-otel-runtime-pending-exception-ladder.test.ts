import { trace } from "@opentelemetry/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DesktopOtelSignal,
  type RendererOtelBridgePayload,
  RendererOtelExportFailureReason,
  type RendererOtelExportResult,
} from "../../shared/renderer-otel-bridge-constants";
import {
  createRendererOtelRuntime,
  PENDING_EXCEPTION_MAX_RETRIES,
} from "../app-otel-runtime";

type ExportTelemetry = (
  payload: RendererOtelBridgePayload
) => Promise<RendererOtelExportResult>;

function recoverableFailure(): RendererOtelExportResult {
  return {
    ok: false,
    reason: RendererOtelExportFailureReason.NotStarted,
  };
}

function okResult(): RendererOtelExportResult {
  return { ok: true, acceptedRecords: 1, droppedRecordsCount: 0 };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  trace.disable();
  vi.restoreAllMocks();
});

describe("pending exception retry ladder", () => {
  it("retries a recoverable failure and recovers once the probe succeeds", async () => {
    const exportTelemetry = vi
      .fn<ExportTelemetry>()
      .mockResolvedValueOnce(recoverableFailure())
      .mockResolvedValueOnce(recoverableFailure())
      .mockResolvedValueOnce(okResult())
      .mockResolvedValue(okResult());
    const runtime = createRendererOtelRuntime({ exportTelemetry });

    runtime.reportException({ error: new Error("first") });
    await flushMicrotasks();
    expect(exportTelemetry).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    await flushMicrotasks();
    expect(exportTelemetry.mock.calls.length).toBeGreaterThanOrEqual(3);

    const callsBeforeDirect = exportTelemetry.mock.calls.length;
    runtime.reportException({ error: new Error("post-recovery") });
    await flushMicrotasks();
    expect(exportTelemetry).toHaveBeenCalledTimes(callsBeforeDirect + 1);
    const [directPayload] = exportTelemetry.mock.calls[callsBeforeDirect];
    expect(directPayload.records).toHaveLength(1);
    expect(directPayload.records[0]).toMatchObject({
      signal: DesktopOtelSignal.Trace,
      name: "exception",
    });
  });

  it("gives up buffering after the max retry count without going terminal", async () => {
    const exportTelemetry = vi
      .fn<ExportTelemetry>()
      .mockResolvedValue(recoverableFailure());
    const runtime = createRendererOtelRuntime({ exportTelemetry });

    runtime.reportException({ error: new Error("never recovers") });
    await flushMicrotasks();

    for (let attempt = 0; attempt < PENDING_EXCEPTION_MAX_RETRIES; attempt++) {
      await vi.advanceTimersByTimeAsync(5000);
      await flushMicrotasks();
    }

    const callsAtLadderEnd = exportTelemetry.mock.calls.length;
    expect(callsAtLadderEnd).toBe(PENDING_EXCEPTION_MAX_RETRIES + 1);

    await vi.advanceTimersByTimeAsync(60_000);
    await flushMicrotasks();
    expect(exportTelemetry.mock.calls.length).toBe(callsAtLadderEnd);

    exportTelemetry.mockResolvedValueOnce(okResult());
    await runtime.start();
    expect(exportTelemetry.mock.calls.length).toBe(callsAtLadderEnd + 1);
  });

  it("drops a scheduled retry when shutdown latches terminal first", async () => {
    const exportTelemetry = vi
      .fn<ExportTelemetry>()
      .mockResolvedValue(recoverableFailure());
    const runtime = createRendererOtelRuntime({ exportTelemetry });

    runtime.reportException({ error: new Error("racing shutdown") });
    await flushMicrotasks();
    expect(exportTelemetry).toHaveBeenCalledTimes(1);

    await runtime.shutdown();

    await vi.advanceTimersByTimeAsync(60_000);
    await flushMicrotasks();
    expect(exportTelemetry).toHaveBeenCalledTimes(1);

    runtime.reportException({ error: new Error("after shutdown") });
    await flushMicrotasks();
    expect(exportTelemetry).toHaveBeenCalledTimes(1);
  });
});
