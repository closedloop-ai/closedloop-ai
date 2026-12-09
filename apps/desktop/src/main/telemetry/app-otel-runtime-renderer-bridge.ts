import { context, type SpanContext, trace } from "@opentelemetry/api";
import type { RendererOtelBridgeRecord } from "../../shared/renderer-otel-bridge-constants.js";
import { hasSpanIdentity } from "../../shared/renderer-otel-bridge-utils.js";

export function resolveRendererIdentityContext(
  records: RendererOtelBridgeRecord[],
  rendererTraceContexts: Map<string, SpanContext>,
  contextLimit: number
): SpanContext | null {
  const traceIds = records
    .filter(hasSpanIdentity)
    .map((record) => record.traceId);
  if (traceIds.length === 0) {
    return null;
  }
  const existingContext = traceIds
    .map((traceId) => rendererTraceContexts.get(traceId))
    .find(
      (spanContext): spanContext is SpanContext => spanContext !== undefined
    );
  const activeSpanContext = trace.getSpan(context.active())?.spanContext();
  const identityContext =
    activeSpanContext ?? existingContext ?? createRendererIngestSpanContext();
  for (const traceId of traceIds) {
    const hasCachedContext = rendererTraceContexts.has(traceId);
    if (!hasCachedContext) {
      while (rendererTraceContexts.size >= contextLimit) {
        const oldestTraceId = rendererTraceContexts.keys().next().value;
        if (oldestTraceId === undefined) {
          break;
        }
        rendererTraceContexts.delete(oldestTraceId);
      }
    }
    if (
      !hasCachedContext ||
      rendererTraceContexts.get(traceId) !== identityContext
    ) {
      rendererTraceContexts.set(traceId, identityContext);
    }
  }
  return identityContext;
}

export function rebaseRendererRecords(
  records: RendererOtelBridgeRecord[],
  identityContext: SpanContext | null
): RendererOtelBridgeRecord[] {
  if (!identityContext) {
    return records;
  }

  return records.map((record) => {
    if (!hasSpanIdentity(record)) {
      return record;
    }
    return {
      ...record,
      traceId: identityContext.traceId,
      parentSpanId: record.parentSpanId ?? identityContext.spanId,
    };
  });
}

function createRendererIngestSpanContext(): SpanContext {
  const span = trace
    .getTracer("closedloop-desktop-renderer-ingest")
    .startSpan("desktop.renderer.otel.ingest", undefined, context.active());
  span.end();
  return span.spanContext();
}
