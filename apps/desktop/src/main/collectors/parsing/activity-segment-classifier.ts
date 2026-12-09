import { createHash } from "node:crypto";
import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import { buildEvidenceTimeline } from "../evidence/build-session-evidence.js";
import {
  type EvidenceUnit,
  emptyCategoryMix,
  ToolCategory,
} from "../evidence/evidence-model.js";
import type { Harness, NormalizedSession } from "../types.js";
import {
  type ActivityCategoryCounts,
  scoreWindow,
} from "./activity-scoring.js";
import { parseMsOrNull, sortedUniqueMs } from "./activity-segment-relabel.js";
import { applyStatefulPhaseCarry } from "./phase-carry.js";
import { computeReviewRequestMs } from "./review-intent-detector.js";
import { applyReworkDetection } from "./rework-detector.js";
import { mergeSlivers } from "./sliver-merge.js";
import { applySubagentPurposeAttribution } from "./subagent-purpose.js";

export const ACTIVITY_CLASSIFIER_VERSION = 16;

export const ACTIVITY_IDLE_GAP_MS = 600_000;

const HYSTERESIS_DWELL_TICKS = 2;

export type ActivitySegmentRecord = {
  phase: ActivityPhase;
  startMs: number;
  endMs: number;
  confidence: number;
  evidenceLayers: string[];
  version: number;
  workItemRef?: string | null;
  subagentId?: string | null;
};

export function activitySegmentId(
  sessionId: string,
  startMs: number,
  version: number
): string {
  return createHash("sha256")
    .update(`${sessionId}|${startMs}|${version}`)
    .digest("hex")
    .slice(0, 16);
}

type SessionBoundsMs = { startMs: number; endMs: number };

export function deriveSessionBoundsMs(
  session: NormalizedSession
): SessionBoundsMs | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const consider = (iso: string | null | undefined): void => {
    if (!iso) {
      return;
    }
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) {
      min = ms < min ? ms : min;
      max = ms > max ? ms : max;
    }
  };
  consider(session.startedAt);
  consider(session.endedAt);
  for (const record of session.tokenSeries ?? []) {
    consider(record.timestamp);
  }
  if (!Number.isFinite(min)) {
    return null;
  }
  const startMs = min;
  const endMs = max + 1;
  return { startMs, endMs };
}

export function classifyActivitySegments(
  session: NormalizedSession,
  harness: Harness
): ActivitySegmentRecord[] {
  const bounds = deriveSessionBoundsMs(session);
  if (!bounds) {
    return [];
  }
  const { startMs, endMs } = bounds;
  const timeline = buildEvidenceTimeline(session, harness);
  const activityMs = sortedUniqueActivityMs(session, timeline, startMs, endMs);

  const segments: ActivitySegmentRecord[] = [];
  appendIdleTiling(segments, timeline, activityMs, startMs, endMs);
  const reworked = applyReworkDetection(segments, session, timeline);
  const stateAware = applyStatefulPhaseCarry(
    reworked,
    computeReviewRequestMs(session)
  );
  const attributed = applySubagentPurposeAttribution(
    stateAware,
    session,
    harness
  );
  return mergeSlivers(attributed);
}

export function segmentIndexForMs(
  segments: readonly Pick<ActivitySegmentRecord, "startMs" | "endMs">[],
  ms: number
): number {
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    const withinUpper = ms < seg.endMs || (isLast && ms <= seg.endMs);
    if (ms >= seg.startMs && withinUpper) {
      return i;
    }
  }
  return -1;
}

function appendActiveSegments(
  segments: ActivitySegmentRecord[],
  timeline: readonly EvidenceUnit[],
  activeStart: number,
  activeBreak: number
): void {
  const ticks = groupTicks(timeline, activeStart, activeBreak);
  if (ticks.length === 0) {
    segments.push(
      makeSegment(ACTIVITY_PHASE.Other, activeStart, activeBreak, 0, [])
    );
    return;
  }
  const runs = windowTicks(ticks);
  for (let j = 0; j < runs.length; j++) {
    const segStart = j === 0 ? activeStart : runs[j].startMs;
    const segEnd = j === runs.length - 1 ? activeBreak : runs[j + 1].startMs;
    const { phase, confidence, layers } = scoreWindow(runs[j].counts);
    segments.push(makeSegment(phase, segStart, segEnd, confidence, layers));
  }
}

type EvidenceTick = { ms: number; counts: ActivityCategoryCounts };

type PhaseRun = { startMs: number; counts: ActivityCategoryCounts };

function groupTicks(
  timeline: readonly EvidenceUnit[],
  activeStart: number,
  activeBreak: number
): EvidenceTick[] {
  const byMs = new Map<number, ActivityCategoryCounts>();
  for (const unit of timeline) {
    if (unit.ms < activeStart || unit.ms >= activeBreak) {
      continue;
    }
    let counts = byMs.get(unit.ms);
    if (!counts) {
      counts = emptyCategoryMix();
      byMs.set(unit.ms, counts);
    }
    counts[unit.category] += 1;
  }
  const ticks: EvidenceTick[] = [];
  for (const [ms, counts] of byMs) {
    ticks.push({ ms, counts });
  }
  ticks.sort((a, b) => a.ms - b.ms);
  return ticks;
}

function windowTicks(ticks: readonly EvidenceTick[]): PhaseRun[] {
  const runs: PhaseRun[] = [];
  let i = 0;
  while (i < ticks.length) {
    const startMs = ticks[i].ms;
    const counts = { ...ticks[i].counts };
    const phase = scoreWindow(counts).phase;
    i = extendRun(ticks, i + 1, counts, phase);
    runs.push({ startMs, counts });
  }
  return runs;
}

function extendRun(
  ticks: readonly EvidenceTick[],
  from: number,
  counts: ActivityCategoryCounts,
  phase: ActivityPhase
): number {
  let i = from;
  while (i < ticks.length) {
    const incoming = scoreWindow(ticks[i].counts).phase;
    const differs = incoming !== phase;
    const declaresPlan =
      phase !== ACTIVITY_PHASE.Plan &&
      ticks[i].counts[ToolCategory.DeclaredPlan] > 0;
    if (differs && (declaresPlan || sustainedShift(ticks, i, phase))) {
      break;
    }
    addCountsInto(counts, ticks[i].counts);
    i++;
  }
  return i;
}

function sustainedShift(
  ticks: readonly EvidenceTick[],
  from: number,
  phase: ActivityPhase
): boolean {
  if (ticks.length - from < HYSTERESIS_DWELL_TICKS) {
    return false;
  }
  const counts = emptyCategoryMix();
  for (let i = from; i < from + HYSTERESIS_DWELL_TICKS; i++) {
    addCountsInto(counts, ticks[i].counts);
  }
  const shifted = scoreWindow(counts).phase;
  return shifted !== phase && shifted !== ACTIVITY_PHASE.Other;
}

function addCountsInto(
  target: ActivityCategoryCounts,
  source: ActivityCategoryCounts
): void {
  for (const category of Object.values(ToolCategory)) {
    target[category] += source[category];
  }
}

function makeSegment(
  phase: ActivityPhase,
  startMs: number,
  endMs: number,
  confidence: number,
  evidenceLayers: string[]
): ActivitySegmentRecord {
  return {
    phase,
    startMs,
    endMs,
    confidence,
    evidenceLayers,
    version: ACTIVITY_CLASSIFIER_VERSION,
  };
}

function makeIdleSegment(
  startMs: number,
  endMs: number
): ActivitySegmentRecord {
  return makeSegment(ACTIVITY_PHASE.Idle, startMs, endMs, 1, []);
}

function sortedUniqueActivityMs(
  session: NormalizedSession,
  timeline: readonly EvidenceUnit[],
  startMs: number,
  endMs: number
): number[] {
  const seen = new Set<number>(sortedUniqueMs(session.tokenSeries ?? []));
  for (const unit of timeline) {
    seen.add(unit.ms);
  }
  for (const tool of session.toolUses) {
    const ms = parseMsOrNull(tool.timestamp);
    if (ms !== null) {
      seen.add(ms);
    }
  }
  return [...seen]
    .filter((ms) => ms >= startMs && ms < endMs)
    .sort((a, b) => a - b);
}

function appendIdleTiling(
  segments: ActivitySegmentRecord[],
  timeline: readonly EvidenceUnit[],
  activityMs: readonly number[],
  startMs: number,
  endMs: number
): void {
  const firstMs = activityMs.at(0);
  const lastMs = activityMs.at(-1);
  if (firstMs === undefined || lastMs === undefined) {
    appendActiveSegments(segments, timeline, startMs, endMs);
    return;
  }
  let activeStart = startMs;
  if (firstMs - startMs >= ACTIVITY_IDLE_GAP_MS) {
    segments.push(makeIdleSegment(startMs, firstMs));
    activeStart = firstMs;
  }
  for (let i = 0; i + 1 < activityMs.length; i++) {
    const gap = activityMs[i + 1] - activityMs[i];
    if (gap < ACTIVITY_IDLE_GAP_MS) {
      continue;
    }
    const activeBreak = activityMs[i] + 1;
    appendActiveSegments(segments, timeline, activeStart, activeBreak);
    segments.push(makeIdleSegment(activeBreak, activityMs[i + 1]));
    activeStart = activityMs[i + 1];
  }
  const activeEnd = lastMs + 1;
  if (endMs - activeEnd >= ACTIVITY_IDLE_GAP_MS) {
    appendActiveSegments(segments, timeline, activeStart, activeEnd);
    segments.push(makeIdleSegment(activeEnd, endMs));
  } else {
    appendActiveSegments(segments, timeline, activeStart, endMs);
  }
}
