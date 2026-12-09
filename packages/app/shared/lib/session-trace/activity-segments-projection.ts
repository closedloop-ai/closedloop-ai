import type { SyncedActivitySegmentRow } from "@repo/api/src/types/agent-session";
import { clamp, clamp01 } from "@repo/api/src/utils/math";
import {
  IDLE_PHASE_KEY,
  OTHER_PHASE_KEY,
} from "@repo/lib/sessions/activity-segment-aggregation";
import { ActivitySegmentKind } from "./activity-segment-kind";

export type ProjectedActivitySegment = {
  key: string;
  phase: string;
  kind: ActivitySegmentKind;
  leftPercent: number;
  widthPercent: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  confidence: number;
  evidenceLayers: string[];
  workItemRef: string | null;
  subagentId: string | null;
};

export const ActivitySegmentsState = {
  Ready: "ready",
  Unavailable: "unavailable",
  Empty: "empty",
} as const;
export type ActivitySegmentsState =
  (typeof ActivitySegmentsState)[keyof typeof ActivitySegmentsState];

export type ActivitySegmentsProjection = {
  state: ActivitySegmentsState;
  segments: ProjectedActivitySegment[];
  spanStartMs: number | null;
  spanEndMs: number | null;
  malformedCount: number;
};

const EMPTY_PROJECTION: ActivitySegmentsProjection = {
  state: ActivitySegmentsState.Unavailable,
  segments: [],
  spanStartMs: null,
  spanEndMs: null,
  malformedCount: 0,
};

const IDLE_PHASES = new Set<string>([IDLE_PHASE_KEY]);
const UNAVAILABLE_PHASES = new Set<string>([OTHER_PHASE_KEY, "unknown", ""]);

export function projectActivitySegments(
  rows: readonly SyncedActivitySegmentRow[] | null | undefined
): ActivitySegmentsProjection {
  if (!Array.isArray(rows) || rows.length === 0) {
    return EMPTY_PROJECTION;
  }

  const valid: NormalizedRow[] = [];
  let malformedCount = 0;
  for (const row of rows) {
    const normalized = normalizeRow(row);
    if (normalized) {
      valid.push(normalized);
    } else {
      malformedCount += 1;
    }
  }

  if (valid.length === 0) {
    return {
      ...EMPTY_PROJECTION,
      state: ActivitySegmentsState.Empty,
      malformedCount,
    };
  }

  const spanStartMs = Math.min(...valid.map((row) => row.startMs));
  const spanEndMs = Math.max(...valid.map((row) => row.endMs));
  const spanMs = Math.max(1, spanEndMs - spanStartMs);

  const segments = valid.map((row, index): ProjectedActivitySegment => {
    const leftPercent = ((row.startMs - spanStartMs) / spanMs) * 100;
    const rawWidth = (row.durationMs / spanMs) * 100;
    const widthPercent = clamp(rawWidth, 0.75, 100 - leftPercent);
    return {
      key: `${row.startMs}-${row.endMs}-${row.phase}-${index}`,
      phase: row.phase,
      kind: classifySegmentKind(row),
      leftPercent,
      widthPercent,
      startMs: row.startMs,
      endMs: row.endMs,
      durationMs: row.durationMs,
      confidence: row.confidence,
      evidenceLayers: row.evidenceLayers,
      workItemRef: row.workItemRef,
      subagentId: row.subagentId,
    };
  });

  return {
    state: ActivitySegmentsState.Ready,
    segments,
    spanStartMs,
    spanEndMs,
    malformedCount,
  };
}

type NormalizedRow = {
  phase: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  confidence: number;
  evidenceLayers: string[];
  workItemRef: string | null;
  subagentId: string | null;
};

function normalizeRow(row: SyncedActivitySegmentRow): NormalizedRow | null {
  const startMs = Number(row.startMs);
  const endMs = Number(row.endMs);
  if (
    !(Number.isFinite(startMs) && Number.isFinite(endMs)) ||
    endMs <= startMs
  ) {
    return null;
  }
  const evidenceLayers = Array.isArray(row.evidenceLayers)
    ? row.evidenceLayers.filter(
        (layer): layer is string => typeof layer === "string"
      )
    : [];
  return {
    phase: typeof row.phase === "string" ? row.phase : "",
    startMs,
    endMs,
    durationMs: endMs - startMs,
    confidence: clampConfidence(row.confidence),
    evidenceLayers,
    workItemRef: row.workItemRef ?? null,
    subagentId: row.subagentId ?? null,
  };
}

function classifySegmentKind(row: NormalizedRow): ActivitySegmentKind {
  const phase = row.phase.trim().toLowerCase();
  if (IDLE_PHASES.has(phase)) {
    return ActivitySegmentKind.Idle;
  }
  if (UNAVAILABLE_PHASES.has(phase) && row.evidenceLayers.length === 0) {
    return ActivitySegmentKind.Unavailable;
  }
  return ActivitySegmentKind.Active;
}

function clampConfidence(value: unknown): number {
  const num = Number(value);
  return clamp01(Number.isFinite(num) ? num : 0);
}
