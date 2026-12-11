import {
  TelemetryAttribute,
  TelemetryServiceName,
} from "@closedloop-ai/telemetry-contract/attributes";
import type { Attributes } from "@opentelemetry/api";
import {
  CompositePropagator,
  W3CTraceContextPropagator,
} from "@opentelemetry/core";
import {
  defaultResource,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import {
  BatchLogRecordProcessor,
  SimpleLogRecordProcessor,
} from "@opentelemetry/sdk-logs";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";
import {
  BatchSpanProcessor,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import {
  containsControlCharacter,
  normalizeAttributes,
} from "../../shared/renderer-otel-bridge-utils.js";
import {
  isUsableDesktopServiceVersion,
  UNRESOLVED_DESKTOP_SERVICE_VERSION,
} from "../util/desktop-service-version.js";
import type { DesktopTelemetryTransport } from "./api-otlp-telemetry-transport.js";
import { withFleetScopedResource } from "./fleet-scoped-metric-exporter.js";
import { createKeylessOtlpExporters } from "./keyless-otlp-exporters.js";
import {
  type DesktopOtelLocalBuffer,
  DesktopOtelLogRecordExporter,
  DesktopOtelMetricExporter,
  DesktopOtelSpanExporter,
} from "./local-buffer-otel-exporters.js";

const DEFAULT_METRIC_EXPORT_INTERVAL_MS = 60_000;
const OTEL_DISABLED_VALUES = new Set(["1", "true", "yes"]);
const DEPLOYMENT_ENVIRONMENT_MAX_LENGTH = 128;
const DESKTOP_TRACE_CONTEXT_PROPAGATOR = new CompositePropagator({
  propagators: [new W3CTraceContextPropagator()],
});

export type StartDesktopOtelSdkOptions = {
  appVersion: string;
  env: NodeJS.ProcessEnv;
  getAppInstallationId: () => string | Promise<string>;
  getDeviceId?: () => string | Promise<string>;
  isPackaged: boolean;
  metricExportIntervalMs?: number;
  telemetryTransport?: DesktopTelemetryTransport;
};

export type StartedDesktopOtelSdk = {
  sdk: NodeSDK;
  resourceAttributes: Attributes;
  deviceId: string | undefined;
  flushPendingSignals: (() => Promise<void>) | null;
};

export function resolveDeploymentEnvironmentName({
  env,
  isPackaged,
}: {
  env: NodeJS.ProcessEnv;
  isPackaged: boolean;
}): string {
  const rawValue = env.CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME?.trim();
  if (
    rawValue &&
    rawValue.length <= DEPLOYMENT_ENVIRONMENT_MAX_LENGTH &&
    !containsControlCharacter(rawValue)
  ) {
    return rawValue;
  }
  return isPackaged ? "production" : "development";
}

export async function startDesktopOtelSdk({
  buffer,
  options,
}: {
  buffer: DesktopOtelLocalBuffer;
  options: StartDesktopOtelSdkOptions;
}): Promise<StartedDesktopOtelSdk> {
  const appInstallationId = await options.getAppInstallationId();
  const deviceId = await options.getDeviceId?.();
  const deploymentEnvironmentName = resolveDeploymentEnvironmentName({
    env: options.env,
    isPackaged: options.isPackaged,
  });
  const serviceVersion = isUsableDesktopServiceVersion(options.appVersion, {
    electronVersion: process.versions.electron,
  })
    ? options.appVersion
    : UNRESOLVED_DESKTOP_SERVICE_VERSION;
  const resource = defaultResource().merge(
    resourceFromAttributes({
      [TelemetryAttribute.ServiceName]: TelemetryServiceName.Desktop,
      [TelemetryAttribute.ServiceVersion]: serviceVersion,
      [TelemetryAttribute.AppInstallationId]: appInstallationId,
      ...(deviceId ? { [TelemetryAttribute.DeviceId]: deviceId } : {}),
      [TelemetryAttribute.DeploymentEnvironmentName]: deploymentEnvironmentName,
    })
  );
  const resourceAttributes = normalizeAttributes(resource.attributes);

  const transport = options.telemetryTransport;
  if (transport) {
    const exporters = createKeylessOtlpExporters(transport);
    const keylessMetricReader = new PeriodicExportingMetricReader({
      exporter: withFleetScopedResource(exporters.metricExporter),
      exportIntervalMillis:
        options.metricExportIntervalMs ?? DEFAULT_METRIC_EXPORT_INTERVAL_MS,
    });
    const logRecordProcessor = new BatchLogRecordProcessor({
      exporter: exporters.logRecordExporter,
    });
    const spanProcessor = new BatchSpanProcessor(exporters.spanExporter);
    const flushPendingSignals = async () => {
      await Promise.allSettled([
        spanProcessor.forceFlush(),
        logRecordProcessor.forceFlush(),
        keylessMetricReader.forceFlush(),
      ]);
      await transport.flush();
    };
    const sdk = new NodeSDK({
      autoDetectResources: false,
      instrumentations: [],
      logRecordProcessors: [logRecordProcessor],
      metricReaders: [keylessMetricReader],
      resource,
      spanProcessors: [spanProcessor],
      textMapPropagator: DESKTOP_TRACE_CONTEXT_PROPAGATOR,
    });
    sdk.start();
    transport.start({
      appInstallationId,
      serviceVersion,
      deploymentEnvironmentName,
    });
    return { sdk, resourceAttributes, deviceId, flushPendingSignals };
  }

  const spanExporter = new DesktopOtelSpanExporter(buffer);
  const logExporter = new DesktopOtelLogRecordExporter(buffer);
  const metricExporter = new DesktopOtelMetricExporter(buffer);
  const metricReader = new PeriodicExportingMetricReader({
    exporter: withFleetScopedResource(metricExporter),
    exportIntervalMillis:
      options.metricExportIntervalMs ?? DEFAULT_METRIC_EXPORT_INTERVAL_MS,
  });

  const sdk = new NodeSDK({
    autoDetectResources: false,
    instrumentations: [],
    logRecordProcessors: [
      new SimpleLogRecordProcessor({ exporter: logExporter }),
    ],
    metricReaders: [metricReader],
    resource,
    spanProcessors: [new SimpleSpanProcessor(spanExporter)],
    textMapPropagator: DESKTOP_TRACE_CONTEXT_PROPAGATOR,
  });
  sdk.start();
  return { sdk, resourceAttributes, deviceId, flushPendingSignals: null };
}

export function isOtelSdkDisabled(env: NodeJS.ProcessEnv): boolean {
  const rawValue = env.OTEL_SDK_DISABLED?.trim().toLowerCase();
  return rawValue ? OTEL_DISABLED_VALUES.has(rawValue) : false;
}
