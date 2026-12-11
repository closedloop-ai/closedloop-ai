import type { Context } from "@opentelemetry/api";
import { SpanKind } from "@opentelemetry/api";
import type {
  ReadableSpan,
  Span,
  SpanProcessor,
} from "@opentelemetry/sdk-trace-node";

const ATTR_DATADOG_RESOURCE_NAME = "resource.name";

const ATTR_NEXT_SPAN_NAME = "next.span_name";

export class RouteResourceSpanProcessor implements SpanProcessor {
  onStart(_span: Span, _parentContext: Context): void {}

  onEnding(span: Span): void {
    stampResourceName(span);
  }

  onEnd(_span: ReadableSpan): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

function stampResourceName(span: Span): void {
  if (span.kind !== SpanKind.SERVER) {
    return;
  }
  const nextSpanName = span.attributes[ATTR_NEXT_SPAN_NAME];
  if (typeof nextSpanName !== "string" || nextSpanName.length === 0) {
    return;
  }
  if (span.attributes[ATTR_DATADOG_RESOURCE_NAME] !== undefined) {
    return;
  }
  try {
    span.setAttribute(ATTR_DATADOG_RESOURCE_NAME, nextSpanName);
  } catch {}
}
