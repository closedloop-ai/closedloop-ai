import {
  type AutonomyBand,
  SpendConfidenceTier,
} from "@repo/api/src/types/session-activity-metrics";
import type { Harness } from "../collectors/types.js";
import { microCentsToUsd, usdToMicroCents } from "../cost/cost-math.js";

export const ActivityState = {
  Explore: "explore",
  Plan: "plan",
  Implement: "implement",
  Review: "review",
  Validate: "validate",
  Rework: "rework",
  Other: "other",
  Idle: "idle",
} as const;
export type ActivityState = (typeof ActivityState)[keyof typeof ActivityState];

export const ACTIVITY_STATE_VALUES = [
  ActivityState.Explore,
  ActivityState.Plan,
  ActivityState.Implement,
  ActivityState.Review,
  ActivityState.Validate,
  ActivityState.Rework,
  ActivityState.Other,
  ActivityState.Idle,
] as const satisfies readonly ActivityState[];

export const TAXONOMY_VERSION = 1;

export const COVERAGE_EXCLUDED_STATES: ReadonlySet<ActivityState> = new Set([
  ActivityState.Other,
  ActivityState.Idle,
]);

export const ConfidenceBucket = SpendConfidenceTier;
export type ConfidenceBucket = SpendConfidenceTier;

export const CONFIDENCE_BUCKET_VALUES = [
  ConfidenceBucket.Low,
  ConfidenceBucket.Medium,
  ConfidenceBucket.High,
] as const satisfies readonly ConfidenceBucket[];

export const CONFIDENCE_BUCKET_CUTPOINTS = {
  lowMaxExclusive: 0.5,
  highMinInclusive: 0.85,
} as const;

export const CONFIDENT_MIN_BUCKET: ConfidenceBucket = ConfidenceBucket.Medium;

export function confidenceBucketFor(value: number): ConfidenceBucket {
  if (value < CONFIDENCE_BUCKET_CUTPOINTS.lowMaxExclusive) {
    return ConfidenceBucket.Low;
  }
  if (value < CONFIDENCE_BUCKET_CUTPOINTS.highMinInclusive) {
    return ConfidenceBucket.Medium;
  }
  return ConfidenceBucket.High;
}

export function isConfident(bucket: ConfidenceBucket): boolean {
  return (
    CONFIDENCE_BUCKET_VALUES.indexOf(bucket) >=
    CONFIDENCE_BUCKET_VALUES.indexOf(CONFIDENT_MIN_BUCKET)
  );
}

export const LengthBand = {
  Short: "short",
  Medium: "medium",
  Long: "long",
} as const;
export type LengthBand = (typeof LengthBand)[keyof typeof LengthBand];

export const SESSION_LENGTH_BAND_CUTPOINTS = {
  shortMaxMsExclusive: 5 * 60_000,
  longMinMsInclusive: 30 * 60_000,
} as const;

export function sessionLengthBandFor(runtimeMs: number): LengthBand {
  if (runtimeMs < SESSION_LENGTH_BAND_CUTPOINTS.shortMaxMsExclusive) {
    return LengthBand.Short;
  }
  if (runtimeMs < SESSION_LENGTH_BAND_CUTPOINTS.longMinMsInclusive) {
    return LengthBand.Medium;
  }
  return LengthBand.Long;
}

export const CohortAxis = {
  Harness: "harness",
  AutonomyBand: "autonomy_band",
  ClosedloopUser: "closedloop_user",
  LengthBand: "length_band",
} as const;
export type CohortAxis = (typeof CohortAxis)[keyof typeof CohortAxis];

export const COHORT_AXIS_VALUES = [
  CohortAxis.Harness,
  CohortAxis.AutonomyBand,
  CohortAxis.ClosedloopUser,
  CohortAxis.LengthBand,
] as const satisfies readonly CohortAxis[];

export const UNKNOWN_HARNESS_KEY = "unknown";

export const MIN_COHORT_CELL_SESSIONS = 3;

export type ClassifiedSegment = {
  state: ActivityState;
  confidence: ConfidenceBucket;
  spendUsd: number;
};

export type SessionCohort = {
  harness: Harness | null;
  autonomyBand: AutonomyBand;
  closedloopUser: boolean;
  lengthBand: LengthBand;
};

export type CoverageSession = {
  sessionId: string;
  cohort: SessionCohort;
  segments: readonly ClassifiedSegment[];
  gapSpendUsd?: number;
};

export type CoverageCell = {
  coveredSpendUsd: number;
  totalSpendUsd: number;
  coverage: number;
  sessionCount: number;
  lowSample: boolean;
};

export type CoverageResult = {
  overall: CoverageCell;
  byCohort: Record<CohortAxis, Record<string, CoverageCell>>;
};

export const ATTRIBUTION_METRIC_VERSION = 1;

type CoverageAccum = {
  coveredMicro: number;
  totalMicro: number;
  sessions: number;
};

export function cohortValue(axis: CohortAxis, cohort: SessionCohort): string {
  switch (axis) {
    case CohortAxis.Harness:
      return cohort.harness ?? UNKNOWN_HARNESS_KEY;
    case CohortAxis.AutonomyBand:
      return cohort.autonomyBand;
    case CohortAxis.ClosedloopUser:
      return cohort.closedloopUser ? "closedloop" : "external";
    case CohortAxis.LengthBand:
      return cohort.lengthBand;
    default:
      return assertNever(axis);
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled cohort axis: ${String(value)}`);
}

function isCoveredSegment(segment: ClassifiedSegment): boolean {
  return (
    isConfident(segment.confidence) &&
    !COVERAGE_EXCLUDED_STATES.has(segment.state)
  );
}

function getOrCreate<T>(map: Map<string, T>, key: string, make: () => T): T {
  const existing = map.get(key);
  if (existing) {
    return existing;
  }
  const created = make();
  map.set(key, created);
  return created;
}

function emptyAxisMaps<T>(): Record<CohortAxis, Map<string, T>> {
  const out = {} as Record<CohortAxis, Map<string, T>>;
  for (const axis of COHORT_AXIS_VALUES) {
    out[axis] = new Map<string, T>();
  }
  return out;
}

function finalizeAxisMaps<TIn, TOut>(
  maps: Record<CohortAxis, Map<string, TIn>>,
  finalize: (value: TIn) => TOut
): Record<CohortAxis, Record<string, TOut>> {
  const out = {} as Record<CohortAxis, Record<string, TOut>>;
  for (const axis of COHORT_AXIS_VALUES) {
    const record: Record<string, TOut> = {};
    for (const [key, value] of [...maps[axis].entries()].sort(byKey)) {
      record[key] = finalize(value);
    }
    out[axis] = record;
  }
  return out;
}

function byKey<T>(a: [string, T], b: [string, T]): number {
  if (a[0] < b[0]) {
    return -1;
  }
  if (a[0] > b[0]) {
    return 1;
  }
  return 0;
}

function addCoverage(accum: CoverageAccum, session: CoverageSession): void {
  accum.sessions += 1;
  for (const segment of session.segments) {
    const micro = usdToMicroCents(segment.spendUsd);
    accum.totalMicro += micro;
    if (isCoveredSegment(segment)) {
      accum.coveredMicro += micro;
    }
  }
  accum.totalMicro += usdToMicroCents(session.gapSpendUsd ?? 0);
}

export function coverageCellFromMicro(
  coveredMicro: number,
  totalMicro: number,
  sessionCount: number
): CoverageCell {
  return {
    coveredSpendUsd: microCentsToUsd(coveredMicro),
    totalSpendUsd: microCentsToUsd(totalMicro),
    coverage: totalMicro === 0 ? 0 : coveredMicro / totalMicro,
    sessionCount,
    lowSample: sessionCount < MIN_COHORT_CELL_SESSIONS,
  };
}

function finalizeCoverage(accum: CoverageAccum): CoverageCell {
  return coverageCellFromMicro(
    accum.coveredMicro,
    accum.totalMicro,
    accum.sessions
  );
}

export function computeCoverage(
  sessions: readonly CoverageSession[]
): CoverageResult {
  const overall: CoverageAccum = {
    coveredMicro: 0,
    totalMicro: 0,
    sessions: 0,
  };
  const byAxis = emptyAxisMaps<CoverageAccum>();
  for (const session of sessions) {
    addCoverage(overall, session);
    for (const axis of COHORT_AXIS_VALUES) {
      const cell = getOrCreate(
        byAxis[axis],
        cohortValue(axis, session.cohort),
        () => ({ coveredMicro: 0, totalMicro: 0, sessions: 0 })
      );
      addCoverage(cell, session);
    }
  }
  return {
    overall: finalizeCoverage(overall),
    byCohort: finalizeAxisMaps(byAxis, finalizeCoverage),
  };
}

export type TokenSpendEvent = {
  createdAt: string;
  costUsd: number;
};

export type SpendSegmentSpan = {
  startTs: string;
  endTs: string;
};

function segmentIndexAt(
  segments: readonly SpendSegmentSpan[],
  ts: string
): number {
  for (let i = 0; i < segments.length; i += 1) {
    if (ts >= segments[i].startTs && ts < segments[i].endTs) {
      return i;
    }
  }
  return -1;
}

export function attributeSegmentSpendUsd(
  events: readonly TokenSpendEvent[],
  segments: readonly SpendSegmentSpan[]
): number[] {
  const micro = segments.map(() => 0);
  for (const event of events) {
    const index = segmentIndexAt(segments, event.createdAt);
    if (index >= 0) {
      micro[index] += usdToMicroCents(event.costUsd);
    }
  }
  return micro.map(microCentsToUsd);
}

export function sessionTotalSpendUsd(
  events: readonly TokenSpendEvent[]
): number {
  let micro = 0;
  for (const event of events) {
    micro += usdToMicroCents(event.costUsd);
  }
  return microCentsToUsd(micro);
}
