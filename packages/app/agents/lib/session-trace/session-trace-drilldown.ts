import type { SessionTraceSpan } from "./session-trace-node";

export type SessionTraceFocusView = {
  roots: readonly SessionTraceSpan[];
  trail: readonly SessionTraceSpan[];
  windowFromMs: number;
  windowToMs: number;
  focused: SessionTraceSpan | null;
};

export function resolveFocusView(
  roots: readonly SessionTraceSpan[],
  focusId: string | null,
  totalMs: number
): SessionTraceFocusView {
  const unfocused: SessionTraceFocusView = {
    roots,
    trail: [],
    windowFromMs: 0,
    windowToMs: totalMs,
    focused: null,
  };
  if (focusId === null) {
    return unfocused;
  }
  const path = findSpanPath(roots, focusId);
  if (path === null) {
    return unfocused;
  }
  const focused = path.at(-1);
  if (focused === undefined) {
    return unfocused;
  }
  return {
    roots: [focused],
    trail: path.slice(0, -1),
    windowFromMs: focused.startMs,
    windowToMs: Math.max(focused.endMs, focused.startMs + 1),
    focused,
  };
}

export function findSpanPath(
  spans: readonly SessionTraceSpan[],
  spanId: string
): readonly SessionTraceSpan[] | null {
  const stack: {
    span: SessionTraceSpan;
    trail: readonly SessionTraceSpan[];
  }[] = [];
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (span !== undefined) {
      stack.push({ span, trail: [] });
    }
  }
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) {
      break;
    }
    const path = [...frame.trail, frame.span];
    if (frame.span.invocation.externalInvocationId === spanId) {
      return path;
    }
    for (let index = frame.span.children.length - 1; index >= 0; index -= 1) {
      const child = frame.span.children[index];
      if (child !== undefined) {
        stack.push({ span: child, trail: path });
      }
    }
  }
  return null;
}
