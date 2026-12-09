import {
  type SessionTrace,
  SessionTraceExtentSource,
  type SessionTraceInvocation,
  type SessionTraceSpan,
} from "./session-trace-node";

/**
 * ISS-14847: a span holds one link to its parent and derives `ancestry` from
 * the chain on each read, so the hierarchy costs space proportional to the span
 * count. Copying the ancestor list into every span retained depth² / 2 entries
 * on a deep chain (49,995,000, about 577 MiB, at 10,000 deep). A prototype
 * getter, not a per-span accessor: an own accessor on each span costs several
 * times a plain span's heap.
 */
class MutableSpan {
  readonly invocation: SessionTraceInvocation;
  depth = 0;
  startMs: number;
  endMs = 0;
  extentSource: SessionTraceExtentSource = SessionTraceExtentSource.Inferred;
  selfMs = 0;
  subtreeMs = 0;
  subtreeCostUsd = 0;
  subtreeFootprintTokens = 0;
  subtreeInputTokens = 0;
  subtreeOutputTokens = 0;
  subtreeErrorCount = 0;
  onCriticalPath = false;
  readonly children: MutableSpan[] = [];
  #parent: MutableSpan | undefined;

  constructor(invocation: SessionTraceInvocation, startMs: number) {
    this.invocation = invocation;
    this.startMs = startMs;
  }

  attachTo(parent: MutableSpan): void {
    parent.children.push(this);
    this.#parent = parent;
  }

  /**
   * Component keys of every ancestor, outermost first. Iterative for the same
   * reason {@link assignHierarchy} is; the links form a tree because
   * `linkParents` re-roots every cycle member.
   */
  get ancestry(): readonly string[] {
    const keys: string[] = [];
    let cursor = this.#parent;
    while (cursor !== undefined) {
      keys.push(cursor.invocation.componentKey);
      cursor = cursor.#parent;
    }
    return keys.reverse();
  }
}

type Interval = { start: number; end: number };

const UNBOUNDED_INFERRED_FLOOR_MS = 1;

export function buildSessionTrace(
  invocations: readonly SessionTraceInvocation[]
): SessionTrace {
  const ordered = [...invocations].sort(
    (left, right) => left.sequence - right.sequence
  );

  const placed: SessionTraceInvocation[] = [];
  const unplaced: SessionTraceInvocation[] = [];
  const instants = new Map<string, number>();
  for (const row of ordered) {
    const instantMs =
      row.invokedAt === null ? Number.NaN : Date.parse(row.invokedAt);
    if (Number.isFinite(instantMs)) {
      placed.push(row);
      instants.set(row.externalInvocationId, instantMs);
      continue;
    }
    unplaced.push(row);
  }

  if (placed.length === 0) {
    return emptyTrace(unplaced);
  }

  const originMs = Math.min(...instants.values());
  const lastStartMs = Math.max(...instants.values());

  const nodes = new Map<string, MutableSpan>();
  for (const row of placed) {
    nodes.set(
      row.externalInvocationId,
      new MutableSpan(
        row,
        (instants.get(row.externalInvocationId) ?? originMs) - originMs
      )
    );
  }

  const roots = linkParents(nodes);

  const traceBound = lastStartMs - originMs + UNBOUNDED_INFERRED_FLOOR_MS;

  for (const root of roots) {
    assignHierarchy(root);
  }
  resolveGroupExtents(roots, traceBound, traceBound);
  markCriticalPath(roots);

  return finishTrace(roots, unplaced, originMs, traceBound);
}

function linkParents(nodes: Map<string, MutableSpan>): MutableSpan[] {
  const cyclic = findCyclicNodes(nodes);
  const roots: MutableSpan[] = [];
  for (const node of nodes.values()) {
    const parentId = node.invocation.parentExternalInvocationId;
    const parent =
      parentId === undefined || cyclic.has(node.invocation.externalInvocationId)
        ? undefined
        : nodes.get(parentId);
    if (parent === undefined) {
      roots.push(node);
      continue;
    }
    node.attachTo(parent);
  }
  for (const node of nodes.values()) {
    node.children.sort((left, right) => left.startMs - right.startMs);
  }
  roots.sort((left, right) => left.startMs - right.startMs);
  return roots;
}

function findCyclicNodes(nodes: Map<string, MutableSpan>): Set<string> {
  const cyclic = new Set<string>();
  const settled = new Set<string>();
  for (const start of nodes.values()) {
    if (settled.has(start.invocation.externalInvocationId)) {
      continue;
    }
    const path: string[] = [];
    const onPath = new Set<string>();
    let cursor: MutableSpan | undefined = start;
    while (cursor !== undefined) {
      const id = cursor.invocation.externalInvocationId;
      if (settled.has(id)) {
        break;
      }
      if (onPath.has(id)) {
        for (const member of path.slice(path.indexOf(id))) {
          cyclic.add(member);
        }
        break;
      }
      path.push(id);
      onPath.add(id);

      const parentId: string | undefined =
        cursor.invocation.parentExternalInvocationId;
      cursor = parentId === undefined ? undefined : nodes.get(parentId);
    }
    for (const id of path) {
      settled.add(id);
    }
  }
  return cyclic;
}

/**
 * Depth for every node under one root.
 *
 * Iterative: the walk is over collected data whose depth this code does not
 * bound, and a recursive descent over a long parent chain overflows the browser
 * stack — which takes the whole tab down rather than degrading.
 */
function assignHierarchy(root: MutableSpan): void {
  const stack: { node: MutableSpan; depth: number }[] = [
    { node: root, depth: 0 },
  ];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) {
      break;
    }
    frame.node.depth = frame.depth;
    for (const child of frame.node.children) {
      stack.push({ node: child, depth: frame.depth + 1 });
    }
  }
}

type ExtentTask =
  | {
      kind: "enter";
      node: MutableSpan;
      nextSiblingStart: number | undefined;
      parentEndBound: number;
    }
  | { kind: "exit"; node: MutableSpan; provisionalEnd: number };

function resolveGroupExtents(
  siblings: readonly MutableSpan[],
  parentEndBound: number,
  traceBound: number
): void {
  const stack: ExtentTask[] = [];
  pushExtentGroup(stack, siblings, parentEndBound);
  while (stack.length > 0) {
    const task = stack.pop();
    if (task === undefined) {
      break;
    }
    if (task.kind === "exit") {
      finaliseExtent(task.node, task.provisionalEnd);
      continue;
    }
    const provisionalEnd = provisionalEndFor(
      task.node,
      task.nextSiblingStart,
      task.parentEndBound,
      traceBound
    );
    stack.push({ kind: "exit", node: task.node, provisionalEnd });
    pushExtentGroup(stack, task.node.children, provisionalEnd);
  }
}

function pushExtentGroup(
  stack: ExtentTask[],
  siblings: readonly MutableSpan[],
  parentEndBound: number
): void {
  for (let index = siblings.length - 1; index >= 0; index -= 1) {
    const node = siblings[index];
    if (node === undefined) {
      continue;
    }
    stack.push({
      kind: "enter",
      node,
      nextSiblingStart: siblings[index + 1]?.startMs,
      parentEndBound,
    });
  }
}

function finaliseExtent(node: MutableSpan, provisionalEnd: number): void {
  node.endMs = Math.max(provisionalEnd, latestChildEnd(node));
  node.subtreeMs = node.endMs - node.startMs;
  node.selfMs = Math.max(
    0,
    node.subtreeMs - unionLength(node.children.map(toInterval))
  );
  rollUpSubtree(node);
}

function rollUpSubtree(node: MutableSpan): void {
  const own = node.invocation;
  let costUsd = own.estimatedCost ?? 0;
  let footprint = own.footprintTokens ?? 0;
  let input = own.inputTokens ?? 0;
  let output = own.outputTokens ?? 0;
  let errors = own.succeeded === false ? 1 : 0;

  for (const child of node.children) {
    costUsd += child.subtreeCostUsd;
    footprint += child.subtreeFootprintTokens;
    input += child.subtreeInputTokens;
    output += child.subtreeOutputTokens;
    errors += child.subtreeErrorCount;
  }

  node.subtreeCostUsd = costUsd;
  node.subtreeFootprintTokens = footprint;
  node.subtreeInputTokens = input;
  node.subtreeOutputTokens = output;
  node.subtreeErrorCount = errors;
}

function provisionalEndFor(
  node: MutableSpan,
  nextSiblingStart: number | undefined,
  parentEndBound: number,
  traceBound: number
): number {
  const measured = node.invocation.durationMs;
  if (measured !== undefined && Number.isFinite(measured) && measured >= 0) {
    node.extentSource = SessionTraceExtentSource.Measured;
    return node.startMs + measured;
  }
  node.extentSource = SessionTraceExtentSource.Inferred;
  const bound = Math.min(
    nextSiblingStart ?? Number.POSITIVE_INFINITY,
    parentEndBound,
    traceBound
  );
  return Math.max(node.startMs + UNBOUNDED_INFERRED_FLOOR_MS, bound);
}

function latestChildEnd(node: MutableSpan): number {
  let latest = node.startMs;
  for (const child of node.children) {
    latest = Math.max(latest, child.endMs);
  }
  return latest;
}

function toInterval(node: MutableSpan): Interval {
  return { start: node.startMs, end: node.endMs };
}

function unionLength(intervals: readonly Interval[]): number {
  if (intervals.length === 0) {
    return 0;
  }
  const sorted = [...intervals].sort((left, right) => left.start - right.start);
  let covered = 0;
  let windowStart = sorted[0].start;
  let windowEnd = sorted[0].end;
  for (const interval of sorted.slice(1)) {
    if (interval.start > windowEnd) {
      covered += windowEnd - windowStart;
      windowStart = interval.start;
      windowEnd = interval.end;
      continue;
    }
    windowEnd = Math.max(windowEnd, interval.end);
  }
  return covered + (windowEnd - windowStart);
}

function markCriticalPath(roots: readonly MutableSpan[]): void {
  let cursor = longestRunning(roots);
  while (cursor !== undefined) {
    cursor.onCriticalPath = true;
    cursor = longestRunning(cursor.children);
  }
}

function longestRunning(
  candidates: readonly MutableSpan[]
): MutableSpan | undefined {
  let longest: MutableSpan | undefined;
  for (const candidate of candidates) {
    if (longest === undefined || candidate.subtreeMs > longest.subtreeMs) {
      longest = candidate;
    }
  }
  return longest;
}

function emptyTrace(unplaced: readonly SessionTraceInvocation[]): SessionTrace {
  return {
    roots: [],
    unplaced,
    originMs: 0,
    totalMs: 0,
    maxDepth: 0,
    spanCount: 0,
    agentCount: 0,
    measuredSpanCount: 0,
    inferredSpanCount: 0,
    errorCount: 0,
    totalFootprintTokens: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    succeededReportedCount: 0,
    durationReportedCount: 0,
    costReportedCount: 0,
    footprintReportedCount: 0,
    turnTokenReportedCount: 0,
  };
}

export type SessionTraceSpanSummary = {
  spanCount: number;
  maxDepth: number;
  agentCount: number;
  wallClockMs: number;
  costUsd: number;
  footprintTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  measuredSpanCount: number;
  inferredSpanCount: number;
  errorCount: number;
};

export function summariseSessionTraceSpans(
  spans: readonly SessionTraceSpan[]
): SessionTraceSpanSummary {
  const agents = new Set<string>();
  const summary: SessionTraceSpanSummary = {
    spanCount: spans.length,
    maxDepth: 0,
    agentCount: 0,
    wallClockMs: 0,
    costUsd: 0,
    footprintTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    measuredSpanCount: 0,
    inferredSpanCount: 0,
    errorCount: 0,
  };

  const baseDepth =
    spans.length === 0 ? 0 : Math.min(...spans.map((span) => span.depth));
  const earliest =
    spans.length === 0 ? 0 : Math.min(...spans.map((span) => span.startMs));
  for (const span of spans) {
    const { invocation } = span;
    summary.maxDepth = Math.max(summary.maxDepth, span.depth - baseDepth);
    summary.wallClockMs = Math.max(summary.wallClockMs, span.endMs - earliest);
    summary.costUsd += invocation.estimatedCost ?? 0;
    summary.footprintTokens += invocation.footprintTokens ?? 0;
    summary.inputTokens += invocation.inputTokens ?? 0;
    summary.outputTokens += invocation.outputTokens ?? 0;
    summary.cacheReadTokens += invocation.cacheReadTokens ?? 0;
    if (span.extentSource === SessionTraceExtentSource.Measured) {
      summary.measuredSpanCount += 1;
    }
    if (span.extentSource === SessionTraceExtentSource.Inferred) {
      summary.inferredSpanCount += 1;
    }
    if (invocation.succeeded === false) {
      summary.errorCount += 1;
    }
    if (invocation.externalAgentId !== undefined) {
      agents.add(invocation.externalAgentId);
    }
  }
  summary.agentCount = agents.size;
  return summary;
}

type SessionTraceTotals = {
  maxDepth: number;
  spanCount: number;
  measuredSpanCount: number;
  inferredSpanCount: number;
  errorCount: number;
  totalMs: number;
  totalFootprintTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  succeededReportedCount: number;
  durationReportedCount: number;
  costReportedCount: number;
  footprintReportedCount: number;
  turnTokenReportedCount: number;
};

function emptyTotals(): SessionTraceTotals {
  return {
    maxDepth: 0,
    spanCount: 0,
    measuredSpanCount: 0,
    inferredSpanCount: 0,
    errorCount: 0,
    totalMs: 0,
    totalFootprintTokens: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    succeededReportedCount: 0,
    durationReportedCount: 0,
    costReportedCount: 0,
    footprintReportedCount: 0,
    turnTokenReportedCount: 0,
  };
}

function accumulateExtent(totals: SessionTraceTotals, span: SessionTraceSpan) {
  totals.spanCount += 1;
  totals.maxDepth = Math.max(totals.maxDepth, span.depth);
  totals.totalMs = Math.max(totals.totalMs, span.endMs);
  if (span.extentSource === SessionTraceExtentSource.Measured) {
    totals.measuredSpanCount += 1;
  }
  if (span.extentSource === SessionTraceExtentSource.Inferred) {
    totals.inferredSpanCount += 1;
  }
}

function accumulateTelemetry(
  totals: SessionTraceTotals,
  invocation: SessionTraceInvocation
) {
  totals.totalFootprintTokens += invocation.footprintTokens ?? 0;
  totals.totalInputTokens += invocation.inputTokens ?? 0;
  totals.totalOutputTokens += invocation.outputTokens ?? 0;
  totals.totalCacheReadTokens += invocation.cacheReadTokens ?? 0;
  if (invocation.succeeded === false) {
    totals.errorCount += 1;
  }
  if (invocation.succeeded !== undefined) {
    totals.succeededReportedCount += 1;
  }
  if (invocation.durationMs !== undefined) {
    totals.durationReportedCount += 1;
  }
  if (invocation.estimatedCost !== undefined) {
    totals.costReportedCount += 1;
  }
  if (invocation.footprintTokens !== undefined) {
    totals.footprintReportedCount += 1;
  }
  if (
    invocation.inputTokens !== undefined ||
    invocation.outputTokens !== undefined
  ) {
    totals.turnTokenReportedCount += 1;
  }
}

function finishTrace(
  roots: readonly MutableSpan[],
  unplaced: readonly SessionTraceInvocation[],
  originMs: number,
  traceBound: number
): SessionTrace {
  const totals = emptyTotals();
  const agents = new Set<string>();

  forEachSpan(roots, (span) => {
    accumulateExtent(totals, span);
    accumulateTelemetry(totals, span.invocation);
    if (span.invocation.externalAgentId !== undefined) {
      agents.add(span.invocation.externalAgentId);
    }
  });

  return {
    ...totals,
    roots: roots as readonly SessionTraceSpan[],
    unplaced,
    originMs,
    totalMs: Math.max(totals.totalMs, traceBound),
    agentCount: agents.size,
  };
}

export function forEachSpan(
  spans: readonly SessionTraceSpan[],
  visit: (span: SessionTraceSpan) => void
): void {
  const stack: SessionTraceSpan[] = [];
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (span !== undefined) {
      stack.push(span);
    }
  }
  while (stack.length > 0) {
    const span = stack.pop();
    if (span === undefined) {
      break;
    }
    visit(span);
    for (let index = span.children.length - 1; index >= 0; index -= 1) {
      const child = span.children[index];
      if (child !== undefined) {
        stack.push(child);
      }
    }
  }
}

export function flattenSpans(
  spans: readonly SessionTraceSpan[]
): SessionTraceSpan[] {
  const flat: SessionTraceSpan[] = [];
  forEachSpan(spans, (span) => flat.push(span));
  return flat;
}

export function findSpanById(
  spans: readonly SessionTraceSpan[],
  externalInvocationId: string
): SessionTraceSpan | undefined {
  return flattenSpans(spans).find(
    (span) => span.invocation.externalInvocationId === externalInvocationId
  );
}

export type SessionTraceDrawnSpanFilter = {
  windowFromMs: number;
  windowToMs: number;
  showCriticalPathOnly: boolean;
};

export function selectDrawnSpans(
  spans: readonly SessionTraceSpan[],
  {
    windowFromMs,
    windowToMs,
    showCriticalPathOnly,
  }: SessionTraceDrawnSpanFilter
): SessionTraceSpan[] {
  return spans.filter(
    (span) =>
      (!showCriticalPathOnly || span.onCriticalPath) &&
      span.endMs >= windowFromMs &&
      span.startMs <= windowToMs
  );
}

export function collectFailedSpans(
  spans: readonly SessionTraceSpan[]
): readonly SessionTraceSpan[] {
  return flattenSpans(spans)
    .filter((span) => span.invocation.succeeded === false)
    .sort(
      (left, right) =>
        left.invocation.sequence - right.invocation.sequence ||
        left.invocation.externalInvocationId.localeCompare(
          right.invocation.externalInvocationId
        )
    );
}
