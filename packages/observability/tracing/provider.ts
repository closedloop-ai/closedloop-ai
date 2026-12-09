import { context, propagation, trace } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchSpanProcessor,
  NodeTracerProvider,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
} from "@opentelemetry/sdk-trace-node";
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from "@opentelemetry/semantic-conventions";
import { resolveServerVersion } from "../telemetry/context";
import {
  resetTraceContextProvider,
  setTraceContextProvider,
} from "../trace-context";
import {
  resolveTracingConfig,
  type TracingConfig,
  TracingDisabledReason,
} from "./config";
import { resetSpanFlushHook, setSpanFlushHook } from "./hooks";
import { RemoteParentEntropySampler } from "./remote-parent-sampler";
import { RouteResourceSpanProcessor } from "./route-resource-processor";
import { SessionMeshSpanProcessor } from "./session-mesh-span-processor";

const ATTR_TRACE_SAMPLE_RATE = "cl.trace.sample_rate";

let tracerProvider: NodeTracerProvider | undefined;
let initResult: TracingConfig | undefined;

export function initTracing(): TracingConfig {
  if (initResult) {
    return initResult;
  }

  const config = resolveTracingConfig();
  initResult = config;
  if (!config.enabled) {
    return config;
  }

  try {
    const provider = createTracerProvider(config);

    registerInstrumentations({
      instrumentations: [
        new PgInstrumentation({
          ignoreConnectSpans: true,
        }),
      ],
      tracerProvider: provider,
    });
    provider.register();
    tracerProvider = provider;
    setTraceContextProvider(readActiveTraceContext);
    setSpanFlushHook(forceFlushSpans);
    return config;
  } catch {
    tracerProvider = undefined;
    initResult = { enabled: false, reason: TracingDisabledReason.InitFailed };
    return initResult;
  }
}

async function forceFlushSpans(): Promise<void> {
  await tracerProvider?.forceFlush();
}

export async function resetTracingForTest(): Promise<void> {
  const provider = tracerProvider;
  tracerProvider = undefined;
  initResult = undefined;
  resetSpanFlushHook();
  resetTraceContextProvider();
  try {
    await provider?.shutdown();
  } catch {}
  trace.disable();
  context.disable();
  propagation.disable();
}

function createTracerProvider(
  config: Extract<TracingConfig, { enabled: true }>
): NodeTracerProvider {
  const exporter = new OTLPTraceExporter({
    url: config.endpoint,
    headers: config.headers,
  });

  return new NodeTracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: config.service,
      [ATTR_SERVICE_VERSION]: resolveServerVersion(),
      "deployment.environment.name": config.env,
      [ATTR_TRACE_SAMPLE_RATE]: config.sampleRate,
    }),

    sampler: new ParentBasedSampler({
      root: new TraceIdRatioBasedSampler(config.sampleRate),
      remoteParentSampled: new RemoteParentEntropySampler(config.sampleRate),
    }),

    spanProcessors: [
      new RouteResourceSpanProcessor(),
      new SessionMeshSpanProcessor(),
      new BatchSpanProcessor(exporter),
    ],
  });
}

function readActiveTraceContext():
  | { traceId: string; spanId: string }
  | undefined {
  const span = trace.getSpan(context.active());
  if (!span?.isRecording()) {
    return undefined;
  }
  const spanContext = span.spanContext();
  return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}
