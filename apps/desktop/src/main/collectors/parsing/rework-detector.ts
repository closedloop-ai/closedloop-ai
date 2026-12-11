import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import {
  EvidenceLayer,
  type EvidenceUnit,
  WORKSPACE_MUTATION_CATEGORIES,
} from "../evidence/evidence-model.js";
import type { NormalizedSession } from "../types.js";
import {
  coalesceAdjacentRuns,
  containingSpan,
  interiorCuts,
  parseMsOrNull,
  type RelabelableSegment,
  sameRunByLabel,
  splitAtCuts,
} from "./activity-segment-relabel.js";

export const REWORK_CONFIDENCE_PROMPT = 0.9;

export const REVIEW_FIX_PROMPT_CUE =
  /(?<![\w-])(?:address|fix|resolv\w*|appl\w*|incorporat\w*|handl\w*|evaluat\w*|action|implement|respond\s+to|act\s+on|go\s+through|work\s+through|rework)(?![\w-])(?:\W+\w+){0,6}?\W+(?:(?:code\s+)?(?:review|reviewer'?s?|pr|cr)\W+(?:comments?|feedback|findings?|notes?|suggestions?)|changes?\s+requested|(?:\d+\s+)?(?:blockers?|criticals?|highs?|mediums?|lows?|nits?)\s+(?:in|on|from)\s+(?:the\s+|this\s+|that\s+)?(?:pr|pull\s+request|review)|\w+['’]s\s+(?:findings?|comments?|feedback))\b/i;

export const REVIEW_COMMENT_REFERENCE_CUE =
  /\b(?:comments?\s+on\s+(?:the\s+|this\s+|that\s+|my\s+|your\s+)?(?:pr|pull\s+request)|(?:pr|pull\s+request|reviewer'?s?|review)\s+comments?)\b/i;
export const REVIEW_FIX_DIRECTIVE_CUE =
  /(?<![\w-])(?:address|fix|resolv\w*|reply|respond|handl\w*|incorporat\w*|appl\w*)(?![\w-])/i;

export const NEGATED_REVIEW_INTENT_CUE =
  /\b(?:no\s+need\s+to|no\s+longer|not\s+going\s+to|do(?:es)?n['’]?t(?:\s+(?:need|have|want|plan)\s+to)?|do\s+not|won['’]?t|will\s+not|shouldn['’]?t|hold\s+off(?:\s+on)?|skip(?:ping)?)\s+(?!forget\b|hesitat\w+|delay\b)(?:[\w-]+\s+){0,3}?(?:address|fix|resolv\w*|appl\w*|incorporat\w*|handl\w*|evaluat\w*|reply|respond|rework|re-?run|re-?do|repeat|restart|perform|review(?:s|ing)?)\b/i;

export function isNegatedReviewIntent(text: string): boolean {
  return NEGATED_REVIEW_INTENT_CUE.test(text);
}

export function isReviewFixPrompt(text: string): boolean {
  if (isNegatedReviewIntent(text)) {
    return false;
  }
  return REVIEW_FIX_PROMPT_CUE.test(text) || hasProximateFixDirective(text);
}

const COMMENT_AUTHORING_FRAME_RE =
  /\b(?:post|leave|write|add|drop|put)\b(?:\W+\w+){0,3}?\W+comments?\s+on\b/i;

const MAX_SPLIT_CLAUSE_PROMPT_CHARS = 600;
const MAX_SPLIT_CLAUSE_SEPARATION_CHARS = 160;

const REVIEW_COMMENT_REFERENCE_SCAN_RE = new RegExp(
  REVIEW_COMMENT_REFERENCE_CUE.source,
  "gi"
);
const REVIEW_FIX_DIRECTIVE_SCAN_RE = new RegExp(
  REVIEW_FIX_DIRECTIVE_CUE.source,
  "gi"
);

function hasProximateFixDirective(text: string): boolean {
  if (
    text.length > MAX_SPLIT_CLAUSE_PROMPT_CHARS ||
    COMMENT_AUTHORING_FRAME_RE.test(text)
  ) {
    return false;
  }
  const references = [...text.matchAll(REVIEW_COMMENT_REFERENCE_SCAN_RE)];
  if (references.length === 0) {
    return false;
  }
  for (const directive of text.matchAll(REVIEW_FIX_DIRECTIVE_SCAN_RE)) {
    const near = references.some(
      (reference) =>
        Math.abs(reference.index - directive.index) <=
        MAX_SPLIT_CLAUSE_SEPARATION_CHARS
    );
    if (near) {
      return true;
    }
  }
  return false;
}

export type ReworkSpan = {
  startMs: number;
  endMs: number;
  confidence: number;
  layers: EvidenceLayer[];
};

const BOUNDARY_KIND_RANK = { exit: 0, enter: 1 } as const;

type BoundaryEvent =
  | { ms: number; kind: "enter"; confidence: number; layer: EvidenceLayer }
  | { ms: number; kind: "exit" };

function humanPromptEvents(session: NormalizedSession): BoundaryEvent[] {
  const events: BoundaryEvent[] = [];
  for (const message of session.messages ?? []) {
    if (message.role !== "human") {
      continue;
    }
    const text = message.text?.trim();
    const ms = parseMsOrNull(message.timestamp);
    if (!text || ms === null) {
      continue;
    }
    if (isReviewFixPrompt(text)) {
      events.push({
        ms,
        kind: "enter",
        confidence: REWORK_CONFIDENCE_PROMPT,
        layer: EvidenceLayer.Declared,
      });
    } else {
      events.push({ ms, kind: "exit" });
    }
  }
  return events;
}

function compareBoundaryEvents(
  a: { event: BoundaryEvent; index: number },
  b: { event: BoundaryEvent; index: number }
): number {
  if (a.event.ms !== b.event.ms) {
    return a.event.ms - b.event.ms;
  }
  const rankDelta =
    BOUNDARY_KIND_RANK[a.event.kind] - BOUNDARY_KIND_RANK[b.event.kind];
  return rankDelta === 0 ? a.index - b.index : rankDelta;
}

function spanLayers(hasDeclared: boolean): EvidenceLayer[] {
  return hasDeclared
    ? [EvidenceLayer.Declared, EvidenceLayer.Structural]
    : [EvidenceLayer.Structural];
}

export function computeReworkSpans(
  session: NormalizedSession,
  sessionEndMs: number
): ReworkSpan[] {
  const ordered = [...humanPromptEvents(session)]
    .map((event, index) => ({ event, index }))
    .sort(compareBoundaryEvents)
    .map((wrapped) => wrapped.event);

  const spans: ReworkSpan[] = [];
  let start: number | null = null;
  let confidence = 0;
  let hasDeclared = false;

  const close = (endMs: number): void => {
    if (start !== null && endMs > start) {
      spans.push({
        startMs: start,
        endMs,
        confidence,
        layers: spanLayers(hasDeclared),
      });
    }
    start = null;
    confidence = 0;
    hasDeclared = false;
  };

  for (const event of ordered) {
    if (event.kind === "enter") {
      if (start === null) {
        start = event.ms;
      }
      confidence = Math.max(confidence, event.confidence);
      hasDeclared ||= event.layer === EvidenceLayer.Declared;
    } else {
      close(event.ms);
    }
  }
  close(sessionEndMs);
  return spans;
}

function spanHasEdit(
  timeline: readonly EvidenceUnit[],
  span: ReworkSpan
): boolean {
  return timeline.some(
    (unit) =>
      WORKSPACE_MUTATION_CATEGORIES.has(unit.category) &&
      unit.ms >= span.startMs &&
      unit.ms < span.endMs
  );
}

export function applyReworkDetection<T extends RelabelableSegment>(
  segments: readonly T[],
  session: NormalizedSession,
  timeline: readonly EvidenceUnit[]
): T[] {
  const sessionEndMs = segments.at(-1)?.endMs;
  if (sessionEndMs === undefined) {
    return [...segments];
  }
  const confirmed = computeReworkSpans(session, sessionEndMs).filter((span) =>
    spanHasEdit(timeline, span)
  );
  if (confirmed.length === 0) {
    return [...segments];
  }
  const relabelled: T[] = [];
  for (const seg of segments) {
    if (seg.phase === ACTIVITY_PHASE.Idle) {
      relabelled.push(seg);
      continue;
    }
    for (const piece of splitAtCuts(seg, interiorCuts(seg, confirmed))) {
      const span = containingSpan(piece, confirmed);
      relabelled.push(
        span
          ? {
              ...piece,
              phase: ACTIVITY_PHASE.Rework,
              confidence: span.confidence,
              evidenceLayers: [...span.layers],
            }
          : piece
      );
    }
  }
  return coalesceAdjacentRuns(relabelled, sameRunByLabel);
}
