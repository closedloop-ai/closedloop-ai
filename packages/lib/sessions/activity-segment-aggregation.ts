import { DECLARED_EVIDENCE_LAYER } from "@repo/api/src/activity-evidence-layers";
import {
  ACTIVITY_PHASE_LABEL,
  UNKNOWN_ACTIVITY_PHASE_LABEL,
} from "@repo/api/src/activity-phase-labels";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import type {
  ActivitySegment,
  SyncedActivitySegmentRow,
  SyncedAgentSessionTokenEvent,
} from "@repo/api/src/types/agent-session";
import { SessionTracePhaseSourceType } from "@repo/api/src/types/agent-session";
import { labelize } from "@repo/api/src/utils/string";

export const OTHER_PHASE_KEY = ACTIVITY_PHASE.Other;
export const IDLE_PHASE_KEY = ACTIVITY_PHASE.Idle;
const EXPLICIT_SOURCE = SessionTracePhaseSourceType.Explicit;
const INFERRED_SOURCE = SessionTracePhaseSourceType.LoopPerf;

export type ActivitySegmentTokenEvent = {
  tMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export function toActivitySegmentTokenEvents(
  events: readonly SyncedAgentSessionTokenEvent[]
): ActivitySegmentTokenEvent[] {
  return events.map((event) => ({
    tMs: Date.parse(event.createdAt),
    costUsd: event.estimatedCostUsd ?? 0,
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    cacheReadTokens: event.cacheReadTokens,
    cacheWriteTokens: event.cacheWriteTokens,
  }));
}

type PhaseAccumulator = {
  key: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  durationMs: number;
  minStartMs: number;
  weightedConfidence: number;
  confidenceWeight: number;
  declaredDurationMs: number;
  inferredDurationMs: number;
};

export function buildActivitySegments(
  rows: readonly SyncedActivitySegmentRow[],
  tokenEvents: readonly ActivitySegmentTokenEvent[]
): ActivitySegment[] {
  if (rows.length === 0) {
    return [];
  }

  const accumulators = new Map<string, PhaseAccumulator>();
  const accumulatorFor = (key: string): PhaseAccumulator => {
    let accumulator = accumulators.get(key);
    if (!accumulator) {
      accumulator = createAccumulator(key);
      accumulators.set(key, accumulator);
    }
    return accumulator;
  };

  const spans = normalizeSpans(rows);
  for (const span of spans) {
    const accumulator = accumulatorFor(span.key);
    accumulator.durationMs += span.durationMs;
    accumulator.minStartMs = Math.min(accumulator.minStartMs, span.startMs);
    if (span.durationMs > 0) {
      accumulator.weightedConfidence += span.confidence * span.durationMs;
      accumulator.confidenceWeight += span.durationMs;
    }
    if (span.declared) {
      accumulator.declaredDurationMs += span.durationMs;
    } else if (span.hasEvidence) {
      accumulator.inferredDurationMs += span.durationMs;
    }
  }

  for (const event of tokenEvents) {
    if (!Number.isFinite(event.tMs)) {
      continue;
    }
    const containing = findContainingSpan(spans, event.tMs);
    const key = containing ? containing.key : OTHER_PHASE_KEY;
    const accumulator = accumulatorFor(key);
    accumulator.inputTokens += finiteOrZero(event.inputTokens);
    accumulator.outputTokens += finiteOrZero(event.outputTokens);
    accumulator.cacheReadTokens += finiteOrZero(event.cacheReadTokens);
    accumulator.cacheWriteTokens += finiteOrZero(event.cacheWriteTokens);
    accumulator.costUsd += finiteOrZero(event.costUsd);
  }

  return [...accumulators.values()].sort(byChronology).map(toActivitySegment);
}

type NormalizedSpan = {
  key: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  confidence: number;
  declared: boolean;
  hasEvidence: boolean;
};

function normalizeSpans(
  rows: readonly SyncedActivitySegmentRow[]
): NormalizedSpan[] {
  return rows
    .map((row): NormalizedSpan => {
      const startMs = finiteOrZero(row.startMs);
      const endMs = finiteOrZero(row.endMs);
      const durationMs = Math.max(0, endMs - startMs);
      const evidenceLayers = Array.isArray(row.evidenceLayers)
        ? row.evidenceLayers
        : [];
      return {
        key: row.phase,
        startMs,
        endMs,
        durationMs,
        confidence: clamp01(row.confidence),
        declared: evidenceLayers.includes(DECLARED_EVIDENCE_LAYER),
        hasEvidence: evidenceLayers.length > 0,
      };
    })
    .sort((left, right) => left.startMs - right.startMs);
}

function findContainingSpan(
  spans: readonly NormalizedSpan[],
  tMs: number
): NormalizedSpan | null {
  let low = 0;
  let high = spans.length - 1;
  let candidateIndex = -1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (spans[mid]!.startMs <= tMs) {
      candidateIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  for (let index = candidateIndex; index >= 0; index--) {
    const span = spans[index]!;
    if (tMs < span.endMs && span.startMs <= tMs) {
      return span;
    }
    if (span.startMs > tMs) {
      break;
    }
  }
  return null;
}

function toActivitySegment(accumulator: PhaseAccumulator): ActivitySegment {
  const confidence =
    accumulator.confidenceWeight > 0
      ? accumulator.weightedConfidence / accumulator.confidenceWeight
      : null;
  return {
    key: accumulator.key,
    label: phaseLabel(accumulator.key),
    inputTokens: accumulator.inputTokens,
    outputTokens: accumulator.outputTokens,
    cacheReadTokens: accumulator.cacheReadTokens,
    cacheWriteTokens: accumulator.cacheWriteTokens,
    costUsd: accumulator.costUsd,
    durationMs: accumulator.durationMs,
    confidence,
    source: resolveSource(accumulator),
    ...(accumulator.key === OTHER_PHASE_KEY ? { isUnclassified: true } : {}),
  };
}

function resolveSource(
  accumulator: PhaseAccumulator
): SessionTracePhaseSourceType | null {
  if (
    accumulator.declaredDurationMs === 0 &&
    accumulator.inferredDurationMs === 0
  ) {
    return null;
  }
  return accumulator.declaredDurationMs >= accumulator.inferredDurationMs
    ? EXPLICIT_SOURCE
    : INFERRED_SOURCE;
}

function phaseLabel(key: string): string {
  const canonical = getCanonicalPhaseLabel(key);
  if (canonical !== undefined) {
    return canonical;
  }
  return labelize(key) || UNKNOWN_ACTIVITY_PHASE_LABEL;
}

function createAccumulator(key: string): PhaseAccumulator {
  return {
    key,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    durationMs: 0,
    minStartMs: Number.POSITIVE_INFINITY,
    weightedConfidence: 0,
    confidenceWeight: 0,
    declaredDurationMs: 0,
    inferredDurationMs: 0,
  };
}

function byChronology(left: PhaseAccumulator, right: PhaseAccumulator): number {
  if (left.minStartMs !== right.minStartMs) {
    return left.minStartMs - right.minStartMs;
  }
  if (left.key < right.key) {
    return -1;
  }
  if (left.key > right.key) {
    return 1;
  }
  return 0;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  if (value < 0) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  return value;
}

const CANONICAL_PHASE_LABELS: Readonly<Record<string, string>> =
  ACTIVITY_PHASE_LABEL;

function getCanonicalPhaseLabel(key: string): string | undefined {
  if (Object.hasOwn(CANONICAL_PHASE_LABELS, key)) {
    return CANONICAL_PHASE_LABELS[key];
  }
  return;
}
