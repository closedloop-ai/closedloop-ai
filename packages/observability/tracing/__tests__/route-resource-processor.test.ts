import { SpanKind, trace } from "@opentelemetry/api";
import type { ReadableSpan, Span } from "@opentelemetry/sdk-trace-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteEnvForTest } from "../../__tests__/test-helpers";
import { resetSpanFlushHook } from "../hooks";
import { initTracing, resetTracingForTest } from "../provider";
import { RouteResourceSpanProcessor } from "../route-resource-processor";

const ATTR_DATADOG_RESOURCE_NAME = "resource.name";
const ATTR_NEXT_SPAN_NAME = "next.span_name";
const BRANCHES_SPAN_NAME = "GET /branches/route";
const GITHUB_FETCH_SPAN_NAME =
  "fetch GET https://api.github.com/repos/closedloop-ai/closedloop-ai/pulls?state=open&per_page=100";
const BARE_METHOD_SPAN_NAME = "GET";
const RSC_BRANCHES_SPAN_NAME = "RSC GET /branches/route";

beforeEach(() => {
  resetSpanFlushHook();
});

afterEach(async () => {
  await resetTracingForTest();
  vi.unstubAllEnvs();
});

function fakeSpan(
  kind: SpanKind,
  attributes: Record<string, unknown>
): Span & { written: Record<string, unknown> } {
  const written: Record<string, unknown> = {};
  const span = {
    kind,
    attributes,
    written,
    setAttribute(key: string, value: unknown) {
      written[key] = value;
      return span;
    },
  };
  return span as unknown as Span & { written: Record<string, unknown> };
}

function enableTracingEnv(): void {
  deleteEnvForTest(
    "DD_TRACING_DISABLED",
    "DD_TRACING_ENABLED",
    "DD_API_KEY",
    "DD_OTLP_TRACES_ENDPOINT",
    "DD_TRACE_SAMPLE_RATE",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_TRACES_HEADERS",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "VERCEL"
  );
  vi.stubEnv("DD_TRACING_ENABLED", "1");
  vi.stubEnv("DD_API_KEY", "dd-test-key");
  vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", "https://otlp.example.test/v1/traces");
  vi.stubEnv("DD_TRACE_SAMPLE_RATE", "1.0");
}

describe("RouteResourceSpanProcessor", () => {
  it("copies the resolved route onto the Datadog resource name", () => {
    const span = fakeSpan(SpanKind.SERVER, {
      [ATTR_NEXT_SPAN_NAME]: BRANCHES_SPAN_NAME,
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBe(BRANCHES_SPAN_NAME);
  });

  it("stamps through setAttribute rather than the readable attribute bag", () => {
    const span = fakeSpan(
      SpanKind.SERVER,
      Object.freeze({ [ATTR_NEXT_SPAN_NAME]: BRANCHES_SPAN_NAME })
    );

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBe(BRANCHES_SPAN_NAME);
  });

  it("does not make a CLIENT fetch URL the resource name", () => {
    const span = fakeSpan(SpanKind.CLIENT, {
      [ATTR_NEXT_SPAN_NAME]: GITHUB_FETCH_SPAN_NAME,
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBeUndefined();
  });

  it("leaves a pg client span untouched", () => {
    const span = fakeSpan(SpanKind.CLIENT, {
      "db.system.name": "postgresql",
      "db.namespace": "app",
      "db.statement.text": "SELECT 1",
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBeUndefined();
  });

  it("leaves an internal Next span untouched", () => {
    const span = fakeSpan(SpanKind.INTERNAL, {
      [ATTR_NEXT_SPAN_NAME]: "executing api route (app) /branches",
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBeUndefined();
  });

  it("does not overwrite a resource name that is already set", () => {
    const span = fakeSpan(SpanKind.SERVER, {
      [ATTR_DATADOG_RESOURCE_NAME]: "pg.query:SELECT app",
      [ATTR_NEXT_SPAN_NAME]: BRANCHES_SPAN_NAME,
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBeUndefined();
  });

  it("does not throw when the span rejects the write", () => {
    const span = fakeSpan(SpanKind.SERVER, {
      [ATTR_NEXT_SPAN_NAME]: BRANCHES_SPAN_NAME,
    });
    span.setAttribute = () => {
      throw new Error("attributes are immutable");
    };

    expect(() => new RouteResourceSpanProcessor().onEnding(span)).not.toThrow();
  });

  it("writes the bare method through unchanged when no route resolved", () => {
    const span = fakeSpan(SpanKind.SERVER, {
      [ATTR_NEXT_SPAN_NAME]: BARE_METHOD_SPAN_NAME,
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBe(
      BARE_METHOD_SPAN_NAME
    );
  });

  it("copies the RSC route shape verbatim", () => {
    const span = fakeSpan(SpanKind.SERVER, {
      [ATTR_NEXT_SPAN_NAME]: RSC_BRANCHES_SPAN_NAME,
    });

    new RouteResourceSpanProcessor().onEnding(span);

    expect(span.written[ATTR_DATADOG_RESOURCE_NAME]).toBe(
      RSC_BRANCHES_SPAN_NAME
    );
  });
});

describe("initTracing route-resource wiring", () => {
  it("stamps the resource name on a SERVER span produced by the live tracer", () => {
    enableTracingEnv();
    expect(initTracing().enabled).toBe(true);

    const span = trace.getTracer("test").startSpan("GET", {
      kind: SpanKind.SERVER,
      attributes: { [ATTR_NEXT_SPAN_NAME]: BRANCHES_SPAN_NAME },
    });
    span.end();

    const ended = span as unknown as ReadableSpan;
    expect(ended.attributes[ATTR_DATADOG_RESOURCE_NAME]).toBe(
      BRANCHES_SPAN_NAME
    );
  });

  it("leaves a CLIENT fetch span produced by the live tracer untouched", () => {
    enableTracingEnv();
    expect(initTracing().enabled).toBe(true);

    const span = trace.getTracer("test").startSpan("fetch GET", {
      kind: SpanKind.CLIENT,
      attributes: { [ATTR_NEXT_SPAN_NAME]: GITHUB_FETCH_SPAN_NAME },
    });
    span.end();

    const ended = span as unknown as ReadableSpan;
    expect(ended.attributes[ATTR_DATADOG_RESOURCE_NAME]).toBeUndefined();
  });
});
