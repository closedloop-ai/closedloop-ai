import type { ActivityPhase } from "@repo/api/src/types/activity-phase";

export function sortedUniqueMs(
  records: readonly { timestamp: string }[]
): number[] {
  const seen = new Set<number>();
  for (const record of records) {
    const ms = Date.parse(record.timestamp);
    if (Number.isFinite(ms)) {
      seen.add(ms);
    }
  }
  return [...seen].sort((a, b) => a - b);
}

export function parseMsOrNull(iso: string | null | undefined): number | null {
  if (!iso) {
    return null;
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export type Span = { startMs: number; endMs: number };

export type RelabelableSegment = {
  phase: ActivityPhase;
  startMs: number;
  endMs: number;
  confidence: number;
  evidenceLayers: string[];
};

export function interiorCuts(seg: Span, spans: readonly Span[]): number[] {
  const cuts = new Set<number>();
  for (const span of spans) {
    if (span.startMs > seg.startMs && span.startMs < seg.endMs) {
      cuts.add(span.startMs);
    }
    if (span.endMs > seg.startMs && span.endMs < seg.endMs) {
      cuts.add(span.endMs);
    }
  }
  return [...cuts].sort((a, b) => a - b);
}

export function splitAtCuts<T extends Span>(seg: T, cuts: number[]): T[] {
  if (cuts.length === 0) {
    return [seg];
  }
  const pieces: T[] = [];
  let start = seg.startMs;
  for (const cut of cuts) {
    pieces.push({ ...seg, startMs: start, endMs: cut });
    start = cut;
  }
  pieces.push({ ...seg, startMs: start, endMs: seg.endMs });
  return pieces;
}

export function containingSpan<S extends Span>(
  piece: Span,
  spans: readonly S[]
): S | undefined {
  return spans.find(
    (span) => piece.startMs >= span.startMs && piece.endMs <= span.endMs
  );
}

export function sameRunByLabel(
  a: RelabelableSegment,
  b: RelabelableSegment
): boolean {
  return (
    a.phase === b.phase &&
    a.confidence === b.confidence &&
    a.evidenceLayers.length === b.evidenceLayers.length &&
    a.evidenceLayers.every((layer, i) => layer === b.evidenceLayers[i])
  );
}

export function coalesceAdjacentRuns<T extends RelabelableSegment>(
  pieces: readonly T[],
  sameRun: (a: T, b: T) => boolean
): T[] {
  const merged: T[] = [];
  for (const piece of pieces) {
    const prev = merged.at(-1);
    if (prev && prev.endMs === piece.startMs && sameRun(prev, piece)) {
      merged[merged.length - 1] = { ...prev, endMs: piece.endMs };
    } else {
      merged.push(piece);
    }
  }
  return merged;
}

export function sameRunByProvenance<
  T extends RelabelableSegment & {
    subagentId?: string | null;
    workItemRef?: string | null;
  },
>(a: T, b: T): boolean {
  return (
    sameRunByLabel(a, b) &&
    (a.subagentId ?? null) === (b.subagentId ?? null) &&
    (a.workItemRef ?? null) === (b.workItemRef ?? null)
  );
}
