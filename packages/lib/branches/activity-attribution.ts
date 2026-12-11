import type { BranchActivitySegment } from "@repo/api/src/types/branch";

export const MICRO_CENTS_PER_USD = 1_000_000;

export function usdToMicroCents(usd: number): number {
  return Math.round(usd * MICRO_CENTS_PER_USD);
}

export function microCentsToUsd(micro: number): number {
  return micro / MICRO_CENTS_PER_USD;
}

export type ActivitySegmentSpan = {
  phase: string;
  startMs: number;
  endMs: number;
  confidence: number;
};

export type ActivitySpendEvent = {
  tMs: number;
  costUsd: number | null;
  positiveCostSignal?: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  sourceId?: string;
};

type SegmentAccumulator = {
  span: ActivitySegmentSpan;
  microCents: number;
  anyPriced: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  sourceEventIds: string[];
  costEvents: NonNullable<BranchActivitySegment["costEvents"]>[number][];
};

type SpanIndexLookup = (tMs: number) => number;

type OrderedSpanLookupState = {
  cursor: number;
};

function isValidSpan(span: ActivitySegmentSpan): boolean {
  return (
    Number.isFinite(span.startMs) &&
    Number.isFinite(span.endMs) &&
    span.endMs > span.startMs
  );
}

function spanIndexAt(
  spans: readonly SegmentAccumulator[],
  tMs: number
): number {
  if (!Number.isFinite(tMs)) {
    return -1;
  }
  for (let i = 0; i < spans.length; i += 1) {
    const { span } = spans[i];
    if (tMs >= span.startMs && tMs < span.endMs) {
      return i;
    }
  }
  return -1;
}

function createSpanIndexLookup(
  spans: readonly SegmentAccumulator[]
): SpanIndexLookup {
  if (spans.length < 2 || !spansAreOrderedNonOverlapping(spans)) {
    return (tMs) => spanIndexAt(spans, tMs);
  }
  const state: OrderedSpanLookupState = { cursor: 0 };
  return (tMs) => orderedSpanIndexAt(spans, tMs, state);
}

function spansAreOrderedNonOverlapping(
  spans: readonly SegmentAccumulator[]
): boolean {
  let previousEndMs = Number.NEGATIVE_INFINITY;
  for (const { span } of spans) {
    if (span.startMs < previousEndMs) {
      return false;
    }
    previousEndMs = span.endMs;
  }
  return true;
}

function orderedSpanIndexAt(
  spans: readonly SegmentAccumulator[],
  tMs: number,
  state: OrderedSpanLookupState
): number {
  if (!Number.isFinite(tMs)) {
    return -1;
  }
  if (state.cursor >= spans.length) {
    const lastSpan = spans.at(-1);
    if (!lastSpan || tMs >= lastSpan.span.endMs) {
      return -1;
    }
    return binarySearchSpanIndexAt(spans, tMs, state);
  }

  const current = spans[state.cursor].span;
  if (tMs >= current.startMs && tMs < current.endMs) {
    return state.cursor;
  }
  if (tMs < current.startMs) {
    return binarySearchSpanIndexAt(spans, tMs, state);
  }

  let nextCursor = state.cursor + 1;
  while (nextCursor < spans.length && tMs >= spans[nextCursor].span.endMs) {
    nextCursor += 1;
  }
  state.cursor = nextCursor;
  if (nextCursor >= spans.length) {
    return -1;
  }
  const next = spans[nextCursor].span;
  return tMs >= next.startMs ? nextCursor : -1;
}

function binarySearchSpanIndexAt(
  spans: readonly SegmentAccumulator[],
  tMs: number,
  state: OrderedSpanLookupState
): number {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    const { span } = spans[middle];
    if (tMs < span.startMs) {
      high = middle - 1;
    } else if (tMs >= span.endMs) {
      low = middle + 1;
    } else {
      state.cursor = middle;
      return middle;
    }
  }
  return -1;
}

export function attributeBranchSessionActivity(
  spans: readonly ActivitySegmentSpan[],
  events: readonly ActivitySpendEvent[]
): BranchActivitySegment[] {
  const accumulators: SegmentAccumulator[] = [];
  for (const span of spans) {
    if (isValidSpan(span)) {
      accumulators.push({
        span,
        microCents: 0,
        anyPriced: false,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        sourceEventIds: [],
        costEvents: [],
      });
    }
  }

  const spanIndexFor = createSpanIndexLookup(accumulators);
  for (const event of events) {
    const index = spanIndexFor(event.tMs);
    if (index < 0) {
      continue;
    }
    const acc = accumulators[index];
    acc.inputTokens += event.inputTokens;
    acc.outputTokens += event.outputTokens;
    acc.cacheReadTokens += event.cacheReadTokens ?? 0;
    acc.cacheWriteTokens += event.cacheWriteTokens ?? 0;
    if (event.sourceId) {
      acc.sourceEventIds.push(event.sourceId);
      if (
        event.costUsd !== null &&
        Number.isFinite(event.costUsd) &&
        event.costUsd >= 0
      ) {
        acc.costEvents.push({
          sourceEventId: event.sourceId,
          occurredAtMs: event.tMs,
          costUsd: event.costUsd,
        });
      }
    }
    if (event.costUsd != null && Number.isFinite(event.costUsd)) {
      acc.microCents += usdToMicroCents(event.costUsd);
      if (hasPositiveCostSignal(event)) {
        acc.anyPriced = true;
      }
    }
  }

  return accumulators.map((acc) => ({
    phase: acc.span.phase,
    startMs: acc.span.startMs,
    endMs: acc.span.endMs,
    costUsd: acc.anyPriced ? microCentsToUsd(acc.microCents) : null,
    inputTokens: acc.inputTokens,
    outputTokens: acc.outputTokens,
    cacheReadTokens: acc.cacheReadTokens,
    cacheWriteTokens: acc.cacheWriteTokens,
    ...(acc.sourceEventIds.length > 0
      ? { sourceEventIds: [...new Set(acc.sourceEventIds)].sort() }
      : {}),
    ...(acc.costEvents.length > 0
      ? {
          costEvents: [...acc.costEvents].sort(
            (left, right) =>
              left.occurredAtMs - right.occurredAtMs ||
              left.sourceEventId.localeCompare(right.sourceEventId)
          ),
        }
      : {}),
    confidence: acc.span.confidence,
  }));
}

function hasPositiveCostSignal(event: ActivitySpendEvent): boolean {
  return (
    (event.costUsd !== null && event.costUsd > 0) ||
    event.positiveCostSignal === true
  );
}
