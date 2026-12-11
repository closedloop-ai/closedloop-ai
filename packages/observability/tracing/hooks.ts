export type SpanFlushHook = () => Promise<void>;

const SPAN_FLUSH_HOOK = Symbol.for("closedloop.observability.spanFlushHook");

type SpanFlushGlobal = typeof globalThis & {
  [SPAN_FLUSH_HOOK]?: SpanFlushHook;
};

const spanFlushGlobal = globalThis as SpanFlushGlobal;

const IS_SERVER_RUNTIME = typeof window === "undefined";

export function setSpanFlushHook(hook: SpanFlushHook): void {
  if (!IS_SERVER_RUNTIME) {
    return;
  }
  spanFlushGlobal[SPAN_FLUSH_HOOK] = hook;
}

export function resetSpanFlushHook(): void {
  if (!IS_SERVER_RUNTIME) {
    return;
  }
  Reflect.deleteProperty(spanFlushGlobal, SPAN_FLUSH_HOOK);
}

export function isTracingActive(): boolean {
  return readSpanFlushHook() !== undefined;
}

export async function flushSpans(): Promise<void> {
  const hook = readSpanFlushHook();
  if (!hook) {
    return;
  }
  try {
    await hook();
  } catch {}
}

function readSpanFlushHook(): SpanFlushHook | undefined {
  if (!IS_SERVER_RUNTIME) {
    return undefined;
  }
  const hook = spanFlushGlobal[SPAN_FLUSH_HOOK];
  return typeof hook === "function" ? hook : undefined;
}
