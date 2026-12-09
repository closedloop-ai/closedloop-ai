import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import type { BranchActivitySegment } from "@repo/api/src/types/branch";
import {
  attributeBranchSessionActivity,
  usdToMicroCents,
} from "../activity-attribution";

export const SPAN_SUM_PARITY_T0 = Date.parse("2026-06-01T00:00:00.000Z");

export type SpanSumParitySpan = {
  startMs: number;
  endMs: number;
  phase: string;
};

export type SpanSumParityEvent = {
  tMs: number;
  costUsd: string | null;
  inputTokens: number;
};

export const SPAN_SUM_PARITY_SPANS: readonly SpanSumParitySpan[] = [
  { startMs: 0, endMs: 1000, phase: ACTIVITY_PHASE.Implement },
  { startMs: 1000, endMs: 2000, phase: ACTIVITY_PHASE.Review },
  { startMs: 5000, endMs: 7000, phase: ACTIVITY_PHASE.Implement },
  { startMs: 6000, endMs: 8000, phase: ACTIVITY_PHASE.Review },
];

export const SPAN_SUM_PARITY_EVENTS: readonly SpanSumParityEvent[] = [
  { tMs: 0, costUsd: "0.000001", inputTokens: 1 },
  ...Array.from({ length: 40 }, (_, index) => ({
    tMs: 100 + index,
    costUsd: "0.000123",
    inputTokens: 1,
  })),
  { tMs: 999, costUsd: "0.250000", inputTokens: 2 },
  { tMs: 1000, costUsd: "0.100000", inputTokens: 4 },
  { tMs: 1500, costUsd: "0.300000", inputTokens: 256 },
  { tMs: 3000, costUsd: "9.000000", inputTokens: 8 },
  { tMs: 5100, costUsd: "0", inputTokens: 64 },
  { tMs: 5200, costUsd: null, inputTokens: 32 },
  { tMs: 6500, costUsd: "0.500000", inputTokens: 16 },
  { tMs: 7500, costUsd: "0.050000", inputTokens: 128 },
];

export function spanSumParityGrain(
  segments: readonly BranchActivitySegment[] | undefined
) {
  return segments?.map(({ sourceEventIds, costEvents, ...segment }) => ({
    ...segment,
    holdsIdentifiedEvents: (sourceEventIds?.length ?? 0) > 0,
    identifiedCostMicroCents: [
      ...new Map(
        (costEvents ?? []).map((event) => [
          event.sourceEventId,
          usdToMicroCents(event.costUsd),
        ])
      ).values(),
    ].reduce((total, microCents) => total + microCents, 0),
    firstIdentifiedAtMs:
      costEvents === undefined || costEvents.length === 0
        ? null
        : Math.min(...costEvents.map((event) => event.occurredAtMs)),
  }));
}

export function expectedSpanSumParity(confidence: number) {
  return spanSumParityGrain(
    attributeBranchSessionActivity(
      SPAN_SUM_PARITY_SPANS.map((span) => ({
        phase: span.phase,
        startMs: SPAN_SUM_PARITY_T0 + span.startMs,
        endMs: SPAN_SUM_PARITY_T0 + span.endMs,
        confidence,
      })),
      SPAN_SUM_PARITY_EVENTS.map((event, index) => ({
        tMs: SPAN_SUM_PARITY_T0 + event.tMs,
        costUsd: event.costUsd === null ? null : Number(event.costUsd),
        inputTokens: event.inputTokens,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        sourceId: `event-${index}`,
      }))
    )
  );
}
