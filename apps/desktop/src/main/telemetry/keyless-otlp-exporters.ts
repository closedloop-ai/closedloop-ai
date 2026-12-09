import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import {
  type Attributes,
  type HrTime,
  SpanKind as OTelSpanKind,
  SpanStatusCode as OTelSpanStatusCode,
  type SpanContext,
  TraceFlags,
} from "@opentelemetry/api";
import {
  ProtobufLogsSerializer,
  ProtobufMetricsSerializer,
  ProtobufTraceSerializer,
} from "@opentelemetry/otlp-transformer";
import {
  type Resource,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import type {
  LogRecordExporter,
  ReadableLogRecord,
} from "@opentelemetry/sdk-logs";
import type {
  AggregationTemporality,
  InstrumentType,
  PushMetricExporter,
  ResourceMetrics,
} from "@opentelemetry/sdk-metrics";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace-base";
import { KeylessTelemetrySignal } from "@repo/shared-platform/keyless-telemetry";
import {
  DesktopOtelSignal,
  type RendererOtelBridgeRecord,
  type RendererOtelGenericBridgeRecord,
} from "../../shared/renderer-otel-bridge-constants.js";
import { hasSpanIdentity } from "../../shared/renderer-otel-bridge-utils.js";
import { AUTH_FAILURE_LOGGER_NAME } from "../cloud/auth-failure-telemetry.js";
import type { DesktopTelemetryTransport } from "./api-otlp-telemetry-transport.js";
import { ONBOARDING_DISCARD_LOGGER_NAME } from "./app-otel-runtime-onboarding-discard.js";
import { selectDesktopMetricTemporality } from "./desktop-metric-temporality.js";

export type TelemetryExportSink = Pick<
  DesktopTelemetryTransport,
  "export" | "flush"
>;

const EXPORT_SUCCESS = { code: 0 } as const;

export type KeylessOtlpExporters = {
  spanExporter: SpanExporter;
  logRecordExporter: LogRecordExporter;
  metricExporter: PushMetricExporter;
};

export function createKeylessOtlpExporters(
  sink: TelemetryExportSink
): KeylessOtlpExporters {
  return {
    spanExporter: new KeylessOtlpSpanExporter(sink),
    logRecordExporter: new KeylessOtlpLogRecordExporter(sink),
    metricExporter: new KeylessOtlpMetricExporter(sink),
  };
}

export function exportRendererBridgeTraceRecords({
  records,
  resourceAttributes,
  sink,
}: {
  records: RendererOtelBridgeRecord[];
  resourceAttributes: Attributes;
  sink: TelemetryExportSink;
}): void {
  const spans = records.flatMap((record) =>
    rendererBridgeRecordToReadableSpan(record, resourceAttributes)
  );
  if (spans.length === 0) {
    return;
  }
  try {
    shipSerialized(
      sink,
      KeylessTelemetrySignal.Traces,
      ProtobufTraceSerializer.serializeRequest(spans)
    );
  } catch {}
}

function shipSerialized(
  sink: TelemetryExportSink,
  signal: KeylessTelemetrySignal,
  body: Uint8Array | undefined
): void {
  if (!body || body.byteLength === 0) {
    return;
  }
  sink.export(signal, body).catch(() => undefined);
}

function hasMetricData(metrics: ResourceMetrics): boolean {
  return metrics.scopeMetrics.some((scope) =>
    scope.metrics.some((metric) => metric.dataPoints.length > 0)
  );
}

function rendererBridgeRecordToReadableSpan(
  record: RendererOtelBridgeRecord,
  resourceAttributes: Attributes
): ReadableSpan[] {
  if (record.signal !== DesktopOtelSignal.Trace || !hasSpanIdentity(record)) {
    return [];
  }
  const endTime = unixNanoStringToHrTime(record.timestampUnixNano);
  return [
    {
      attributes: record.attributes ?? {},
      droppedAttributesCount: record.droppedAttributesCount ?? 0,
      droppedEventsCount: record.droppedEventsCount ?? 0,
      droppedLinksCount: record.droppedLinksCount ?? 0,
      duration: [0, 0],
      ended: true,
      endTime,
      events: [],
      instrumentationScope: record.instrumentationScope ?? {
        name: "closedloop-desktop-renderer",
      },
      kind: mapSpanKind(record.kind),
      links: [],
      name: record.name ?? "",
      ...(record.parentSpanId
        ? {
            parentSpanContext: spanContext(record.traceId, record.parentSpanId),
          }
        : {}),
      resource: resourceFromAttributes(resourceAttributes),
      spanContext: () => spanContext(record.traceId, record.spanId),
      startTime: endTime,
      status: {
        code: mapSpanStatusCode(record.status?.code),
        ...(record.status?.message ? { message: record.status.message } : {}),
      },
    },
  ];
}

function unixNanoStringToHrTime(value: string | undefined): HrTime {
  if (!value) {
    return [0, 0];
  }
  try {
    const unixNano = BigInt(value);
    return [
      Number(unixNano / 1_000_000_000n),
      Number(unixNano % 1_000_000_000n),
    ];
  } catch {
    return [0, 0];
  }
}

function spanContext(traceId: string, spanId: string): SpanContext {
  return {
    spanId,
    traceFlags: TraceFlags.SAMPLED,
    traceId,
  };
}

function mapSpanKind(
  kind: RendererOtelGenericBridgeRecord["kind"]
): OTelSpanKind {
  switch (kind) {
    case "server":
      return OTelSpanKind.SERVER;
    case "client":
      return OTelSpanKind.CLIENT;
    case "producer":
      return OTelSpanKind.PRODUCER;
    case "consumer":
      return OTelSpanKind.CONSUMER;
    default:
      return OTelSpanKind.INTERNAL;
  }
}

function mapSpanStatusCode(
  code:
    | NonNullable<RendererOtelGenericBridgeRecord["status"]>["code"]
    | undefined
): OTelSpanStatusCode {
  switch (code) {
    case "ok":
      return OTelSpanStatusCode.OK;
    case "error":
      return OTelSpanStatusCode.ERROR;
    default:
      return OTelSpanStatusCode.UNSET;
  }
}

class KeylessOtlpSpanExporter implements SpanExporter {
  private readonly sink: TelemetryExportSink;

  constructor(sink: TelemetryExportSink) {
    this.sink = sink;
  }

  export(
    spans: ReadableSpan[],
    resultCallback: Parameters<SpanExporter["export"]>[1]
  ): void {
    try {
      if (spans.length > 0) {
        shipSerialized(
          this.sink,
          KeylessTelemetrySignal.Traces,
          ProtobufTraceSerializer.serializeRequest(spans)
        );
      }
    } catch {}
    resultCallback(EXPORT_SUCCESS);
  }

  async forceFlush(): Promise<void> {
    try {
      await this.sink.flush();
    } catch {}
  }

  async shutdown(): Promise<void> {}
}

class KeylessOtlpLogRecordExporter implements LogRecordExporter {
  private readonly sink: TelemetryExportSink;

  constructor(sink: TelemetryExportSink) {
    this.sink = sink;
  }

  export(
    logs: ReadableLogRecord[],
    resultCallback: Parameters<LogRecordExporter["export"]>[1]
  ): void {
    try {
      const deidentified: ReadableLogRecord[] = [];
      const rest: ReadableLogRecord[] = [];
      for (const record of logs) {
        if (DEIDENTIFIED_LOGGER_NAMES.has(record.instrumentationScope.name)) {
          deidentified.push(withDeidentifiedResource(record));
        } else {
          rest.push(record);
        }
      }
      for (const batch of [rest, deidentified]) {
        if (batch.length > 0) {
          shipSerialized(
            this.sink,
            KeylessTelemetrySignal.Logs,
            ProtobufLogsSerializer.serializeRequest(batch)
          );
        }
      }
    } catch {}
    resultCallback(EXPORT_SUCCESS);
  }

  async forceFlush(): Promise<void> {
    try {
      await this.sink.flush();
    } catch {}
  }

  async shutdown(): Promise<void> {}
}

const DEIDENTIFIED_LOGGER_NAMES: ReadonlySet<string> = new Set([
  AUTH_FAILURE_LOGGER_NAME,
  ONBOARDING_DISCARD_LOGGER_NAME,
]);

const DEIDENTIFIED_RESOURCE_ATTRIBUTES: readonly string[] = [
  TelemetryAttribute.ServiceName,
  TelemetryAttribute.ServiceVersion,
  TelemetryAttribute.DeploymentEnvironmentName,
];

function deidentifyResource(resource: Resource): Resource {
  const attributes: Attributes = {};
  for (const key of DEIDENTIFIED_RESOURCE_ATTRIBUTES) {
    const value = resource.attributes[key];
    if (value !== undefined) {
      attributes[key] = value;
    }
  }
  return resourceFromAttributes(attributes);
}

function withDeidentifiedResource(
  record: ReadableLogRecord
): ReadableLogRecord {
  return {
    attributes: record.attributes,
    body: record.body,
    droppedAttributesCount: record.droppedAttributesCount,
    eventName: record.eventName,
    hrTime: record.hrTime,
    hrTimeObserved: record.hrTimeObserved,
    instrumentationScope: record.instrumentationScope,
    resource: deidentifyResource(record.resource),
    severityNumber: record.severityNumber,
    severityText: record.severityText,
    spanContext: record.spanContext,
  };
}

class KeylessOtlpMetricExporter implements PushMetricExporter {
  private readonly sink: TelemetryExportSink;

  constructor(sink: TelemetryExportSink) {
    this.sink = sink;
  }

  export(
    metrics: ResourceMetrics,
    resultCallback: Parameters<PushMetricExporter["export"]>[1]
  ): void {
    try {
      if (hasMetricData(metrics)) {
        shipSerialized(
          this.sink,
          KeylessTelemetrySignal.Metrics,
          ProtobufMetricsSerializer.serializeRequest(metrics)
        );
      }
    } catch {}
    resultCallback(EXPORT_SUCCESS);
  }

  selectAggregationTemporality(
    instrumentType: InstrumentType
  ): AggregationTemporality {
    return selectDesktopMetricTemporality(instrumentType);
  }

  async forceFlush(): Promise<void> {
    try {
      await this.sink.flush();
    } catch {}
  }

  async shutdown(): Promise<void> {}
}
