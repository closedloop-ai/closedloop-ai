export type TraceContext = {
  traceId: string;
  spanId: string;
};

export type TraceContextProvider = () => TraceContext | undefined;

const TRACE_CONTEXT_PROVIDER = Symbol.for(
  "closedloop.observability.traceContextProvider"
);

type TraceContextGlobal = typeof globalThis & {
  [TRACE_CONTEXT_PROVIDER]?: TraceContextProvider;
};

const traceContextGlobal = globalThis as TraceContextGlobal;

const IS_SERVER_RUNTIME = typeof window === "undefined";

export function setTraceContextProvider(provider: TraceContextProvider): void {
  if (!IS_SERVER_RUNTIME) {
    return;
  }
  traceContextGlobal[TRACE_CONTEXT_PROVIDER] = provider;
}

export function resetTraceContextProvider(): void {
  if (!IS_SERVER_RUNTIME) {
    return;
  }
  Reflect.deleteProperty(traceContextGlobal, TRACE_CONTEXT_PROVIDER);
}

export function getTraceContext(): TraceContext | undefined {
  if (!IS_SERVER_RUNTIME) {
    return undefined;
  }
  const provider = traceContextGlobal[TRACE_CONTEXT_PROVIDER];
  if (!provider) {
    return undefined;
  }
  try {
    return provider();
  } catch {
    return undefined;
  }
}

export function toLogCorrelationFields(
  context: TraceContext
): Record<string, string> {
  return {
    "dd.trace_id": context.traceId,
    "dd.span_id": context.spanId,
  };
}
