import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  SpanStatusCode as OTelSpanStatusCode,
  trace,
} from "@opentelemetry/api";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-base";
import {
  SimpleSpanProcessor,
  WebTracerProvider,
} from "@opentelemetry/sdk-trace-web";
import { sanitizeDesktopException } from "../shared/exception-sanitizer";
import { exponentialBackoffMs } from "../shared/exponential-backoff";
import {
  buildRenderCommitBridgeRecord,
  type RenderCommitEvent,
  RendererRenderPhase,
} from "../shared/render-commit-event";
import {
  DesktopOtelSignal,
  RENDERER_RENDER_COMMIT_SAMPLE_RATE,
  type RendererOtelBridgePayload,
  type RendererOtelBridgeRecord,
  type RendererOtelExceptionAttributes,
  RendererOtelExportFailureReason,
  type RendererOtelExportResult,
} from "../shared/renderer-otel-bridge-constants";
import {
  hrTimeToUnixNanoString,
  isTerminalRendererOtelResult,
  normalizeAttributes,
  normalizeInstrumentationScope,
  normalizeSpanKind,
  normalizeSpanStatus,
} from "../shared/renderer-otel-bridge-utils";

export type RendererOtelRuntime = {
  start: () => Promise<void>;
  reportException: (input: RendererExceptionReportInput) => void;
  reportRenderCommit: (input: RenderCommitEvent) => void;
  shutdown: () => Promise<void>;
};

export type RendererExceptionReportInput = {
  error: unknown;
  componentStack?: string;
};

export type CreateRendererOtelRuntimeOptions = {
  exportTelemetry?: (
    payload: RendererOtelBridgePayload
  ) => Promise<RendererOtelExportResult>;
  renderCommitSampler?: () => boolean;
};

const RENDERER_BOOTSTRAP_RECORD: RendererOtelBridgeRecord = {
  signal: DesktopOtelSignal.Trace,
  instrumentationScope: { name: "closedloop-desktop-renderer" },
  name: "desktop.renderer.otel.bootstrap",
};
const RENDERER_TRACER_NAME = "closedloop-desktop-renderer";
const RENDERER_EXCEPTION_SPAN_NAME = "exception";

export const PENDING_EXCEPTION_QUEUE_LIMIT = 8;
export const PENDING_EXCEPTION_MAX_RETRIES = 6;
const PENDING_EXCEPTION_RETRY_BASE_MS = 250;
const PENDING_EXCEPTION_RETRY_MAX_MS = 4000;

export function createRendererOtelRuntime({
  exportTelemetry,
  renderCommitSampler,
}: CreateRendererOtelRuntimeOptions): RendererOtelRuntime {
  let provider: WebTracerProvider | null = null;
  let startPromise: Promise<void> | null = null;
  let terminalNoop = false;
  let started = false;
  const pendingExceptions: RendererOtelBridgeRecord[] = [];
  let pendingExceptionRetries = 0;
  let pendingExceptionLadderSpent = false;
  let pendingExceptionDrainActive = false;
  let pendingExceptionTimer: ReturnType<typeof setTimeout> | null = null;
  const shouldKeepRenderCommit =
    renderCommitSampler ??
    (() => Math.random() < RENDERER_RENDER_COMMIT_SAMPLE_RATE);

  return {
    start() {
      return ensureStarted();
    },
    reportException(input) {
      if (!exportTelemetry || terminalNoop) {
        return;
      }
      if (!started) {
        queuePendingException({
          signal: DesktopOtelSignal.Log,
          name: RENDERER_EXCEPTION_SPAN_NAME,
          attributes: rendererExceptionAttributes(input),
        });
        startPendingExceptionDrain();
        return;
      }
      withStartedRendererRuntime(() => {
        const span = trace
          .getTracer(RENDERER_TRACER_NAME)
          .startSpan(RENDERER_EXCEPTION_SPAN_NAME, {
            attributes: rendererExceptionAttributes(input),
          });
        span.setStatus({ code: OTelSpanStatusCode.ERROR });
        span.end();
      });
    },
    reportRenderCommit(input) {
      if (!exportTelemetry || terminalNoop) {
        return;
      }
      if (
        input.phase !== RendererRenderPhase.Mount &&
        !shouldKeepRenderCommit()
      ) {
        return;
      }
      withStartedRendererRuntime(() => {
        const record = buildRenderCommitBridgeRecord(input);
        trace
          .getTracer(RENDERER_TRACER_NAME)
          .startSpan(record.name ?? "", { attributes: record.attributes })
          .end();
      });
    },
    async shutdown() {
      terminalNoop = true;
      clearPendingExceptionRetry();
      pendingExceptions.length = 0;
      pendingExceptionRetries = 0;
      pendingExceptionLadderSpent = false;
      if (startPromise) {
        await startPromise;
      }
      if (provider) {
        await provider.shutdown();
      }
      provider = null;
      started = false;
    },
  };

  async function startRendererRuntime(
    bridgeExport: NonNullable<
      CreateRendererOtelRuntimeOptions["exportTelemetry"]
    >
  ): Promise<void> {
    const probeResult = await bridgeExport({
      records: [RENDERER_BOOTSTRAP_RECORD],
    });
    if (!probeResult.ok) {
      if (isTerminalRendererOtelResult(probeResult)) {
        latchTerminalNoop();
      }
      return;
    }

    const exporter = new RendererOtelSpanExporter(
      bridgeExport,
      () => terminalNoop,
      latchTerminalNoop
    );
    provider = new WebTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    });
    provider.register();
    started = true;
  }

  function ensureStarted(): Promise<void> {
    if (terminalNoop || started) {
      return Promise.resolve();
    }
    if (!exportTelemetry) {
      latchTerminalNoop();
      return Promise.resolve();
    }
    if (!startPromise) {
      startPromise = startRendererRuntime(exportTelemetry)
        .catch(() => {
          latchTerminalNoop();
        })
        .finally(() => {
          startPromise = null;
        });
    }
    return startPromise;
  }

  function queuePendingException(record: RendererOtelBridgeRecord): void {
    if (
      !pendingExceptionLadderSpent &&
      pendingExceptions.length < PENDING_EXCEPTION_QUEUE_LIMIT
    ) {
      pendingExceptions.push(record);
    }
  }

  function clearPendingExceptionRetry(): void {
    if (pendingExceptionTimer !== null) {
      clearTimeout(pendingExceptionTimer);
      pendingExceptionTimer = null;
    }
  }

  function schedulePendingExceptionRetry(): void {
    if (terminalNoop) {
      pendingExceptions.length = 0;
      return;
    }
    if (pendingExceptionTimer !== null || pendingExceptions.length === 0) {
      return;
    }
    if (pendingExceptionRetries >= PENDING_EXCEPTION_MAX_RETRIES) {
      pendingExceptionLadderSpent = true;
      pendingExceptions.length = 0;
      return;
    }
    pendingExceptionRetries += 1;
    const delayMs = exponentialBackoffMs(
      pendingExceptionRetries,
      PENDING_EXCEPTION_RETRY_BASE_MS,
      PENDING_EXCEPTION_RETRY_MAX_MS
    );
    pendingExceptionTimer = setTimeout(() => {
      pendingExceptionTimer = null;
      startPendingExceptionDrain();
    }, delayMs);
  }

  function startPendingExceptionDrain(): void {
    drainPendingExceptions().catch(latchTerminalNoop);
  }

  function latchTerminalNoop(): void {
    terminalNoop = true;
    clearPendingExceptionRetry();
    pendingExceptions.length = 0;
  }

  async function drainPendingExceptions(): Promise<void> {
    if (pendingExceptionDrainActive || !exportTelemetry) {
      return;
    }
    pendingExceptionDrainActive = true;
    try {
      while (!terminalNoop && pendingExceptions.length > 0) {
        const result = await exportTelemetry({
          records: [pendingExceptions[0]],
        }).catch(() => null);
        if (!consumePendingExceptionResult(result)) {
          return;
        }
      }
      pendingExceptionRetries = 0;
      ensureStarted().catch(latchTerminalNoop);
    } finally {
      pendingExceptionDrainActive = false;
    }
  }

  function consumePendingExceptionResult(
    result: RendererOtelExportResult | null
  ): boolean {
    if (result === null || isTerminalRendererOtelResult(result)) {
      latchTerminalNoop();
      return false;
    }
    if (
      result.ok ||
      result.reason === RendererOtelExportFailureReason.InvalidPayload
    ) {
      pendingExceptions.shift();
      return true;
    }
    schedulePendingExceptionRetry();
    return false;
  }

  function withStartedRendererRuntime(callback: () => void): void {
    if (started) {
      callback();
      return;
    }
    ensureStarted()
      .then(() => {
        if (started && !terminalNoop) {
          callback();
        }
      })
      .catch(latchTerminalNoop);
  }
}

function rendererExceptionAttributes(
  input: RendererExceptionReportInput
): RendererOtelExceptionAttributes {
  const attributes = sanitizeDesktopException({
    error: input.error,
    origin: AppExceptionOrigin.Renderer,
    componentStack: input.componentStack,
  });

  return {
    [TelemetryAttribute.ExceptionType]:
      attributes[TelemetryAttribute.ExceptionType],
    [TelemetryAttribute.AppExceptionOrigin]: AppExceptionOrigin.Renderer,
    ...(attributes[TelemetryAttribute.ExceptionMessage]
      ? {
          [TelemetryAttribute.ExceptionMessage]:
            attributes[TelemetryAttribute.ExceptionMessage],
        }
      : {}),
    ...(attributes[TelemetryAttribute.ExceptionStacktrace]
      ? {
          [TelemetryAttribute.ExceptionStacktrace]:
            attributes[TelemetryAttribute.ExceptionStacktrace],
        }
      : {}),
  };
}

class RendererOtelSpanExporter implements SpanExporter {
  private readonly exportTelemetry: NonNullable<
    CreateRendererOtelRuntimeOptions["exportTelemetry"]
  >;
  private readonly shouldSkipExport: () => boolean;
  private readonly markTerminalNoop: () => void;

  constructor(
    exportTelemetry: NonNullable<
      CreateRendererOtelRuntimeOptions["exportTelemetry"]
    >,
    shouldSkipExport: () => boolean,
    markTerminalNoop: () => void
  ) {
    this.exportTelemetry = exportTelemetry;
    this.shouldSkipExport = shouldSkipExport;
    this.markTerminalNoop = markTerminalNoop;
  }

  export(
    spans: ReadableSpan[],
    resultCallback: Parameters<SpanExporter["export"]>[1]
  ): void {
    if (this.shouldSkipExport()) {
      resultCallback({ code: 0 });
      return;
    }

    this.exportTelemetry({
      records: spans.map(spanToBridgeRecord),
    })
      .then((result) => {
        if (isTerminalRendererOtelResult(result)) {
          this.markTerminalNoop();
        }
        resultCallback({ code: result.ok ? 0 : 1 });
      })
      .catch(() => {
        this.markTerminalNoop();
        resultCallback({ code: 1 });
      });
  }

  async forceFlush(): Promise<void> {}

  async shutdown(): Promise<void> {}
}

function spanToBridgeRecord(span: ReadableSpan): RendererOtelBridgeRecord {
  const spanContext = span.spanContext();
  return {
    signal: DesktopOtelSignal.Trace,
    instrumentationScope: normalizeInstrumentationScope(
      span.instrumentationScope
    ),
    timestampUnixNano: hrTimeToUnixNanoString(span.endTime),
    traceId: spanContext.traceId,
    spanId: spanContext.spanId,
    ...(span.parentSpanContext
      ? { parentSpanId: span.parentSpanContext.spanId }
      : {}),
    kind: normalizeSpanKind(span.kind),
    status: normalizeSpanStatus(span.status),
    name: span.name,
    attributes: normalizeAttributes(span.attributes),
    ...(span.droppedAttributesCount === 0
      ? {}
      : { droppedAttributesCount: span.droppedAttributesCount }),
    ...(span.droppedEventsCount === 0
      ? {}
      : { droppedEventsCount: span.droppedEventsCount }),
    ...(span.droppedLinksCount === 0
      ? {}
      : { droppedLinksCount: span.droppedLinksCount }),
  };
}
