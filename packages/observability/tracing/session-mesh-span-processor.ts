import type { Span as ApiSpan, Context } from "@opentelemetry/api";
import { trace } from "@opentelemetry/api";
import type { Span, SpanProcessor } from "@opentelemetry/sdk-trace-node";

const ATTR_SESSION_MESH = "cl.session_mesh";

const ATTR_HTTP_TARGET = "http.target";

export class SessionMeshSpanProcessor implements SpanProcessor {
  private readonly meshSpans = new WeakSet<ApiSpan>();

  onStart(span: Span, parentContext: Context): void {
    const parent = trace.getSpan(parentContext);
    if (!((parent && this.meshSpans.has(parent)) || isMeshRequest(span))) {
      return;
    }
    this.meshSpans.add(span);
    span.setAttribute(ATTR_SESSION_MESH, true);
  }

  onEnd(): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

function isMeshRequest(span: Span): boolean {
  const target = span.attributes[ATTR_HTTP_TARGET];
  return typeof target === "string" && target.startsWith("/session-mesh/");
}
