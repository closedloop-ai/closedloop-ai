import type { ActivityPhase } from "@repo/api/src/types/activity-phase";
import { microCentsToUsd, usdToMicroCents } from "../../../cost/cost-math.js";
import {
  type ActivityState,
  type ClassifiedSegment,
  CONFIDENT_MIN_BUCKET,
  type CoverageResult,
  type CoverageSession,
  computeCoverage,
  confidenceBucketFor,
  type SessionCohort,
} from "../../../telemetry/attribution-metrics.js";
import {
  detectLinguisticSignal,
  type LinguisticSignal,
} from "./linguistic-features.js";
import { isResidualSegment } from "./residual-selector.js";

export type DistillSegmentInput = {
  state: ActivityState;
  confidence: number;
  spendUsd: number;
  prose: string;
};

export type DistillSessionInput = {
  sessionId: string;
  cohort: SessionCohort;
  segments: readonly DistillSegmentInput[];
  gapSpendUsd: number;
};

export type RuleSupport = {
  ruleId: string;
  phase: ActivityPhase;
  cue: string;
  sessions: number;
  segments: number;
  residualSpendUsd: number;
};

export type DistillationReport = {
  sessionCount: number;
  segmentCount: number;
  residualSegmentCount: number;
  totalSpendUsd: number;
  residualSpendUsd: number;
  matchedResidualSpendUsd: number;
  before: CoverageResult;
  after: CoverageResult;
  overallCoverageUplift: number;
  proposedRules: RuleSupport[];
};

type RuleTally = {
  phase: ActivityPhase;
  cue: string;
  sessions: Set<string>;
  segments: number;
  residualSpendMicro: number;
};

type Stats = {
  segments: number;
  residualSegments: number;
  totalMicro: number;
  residualMicro: number;
  matchedMicro: number;
};

function toClassified(segment: DistillSegmentInput): ClassifiedSegment {
  return {
    state: segment.state,
    confidence: confidenceBucketFor(segment.confidence),
    spendUsd: segment.spendUsd,
  };
}

function relabeled(
  segment: DistillSegmentInput,
  phase: ActivityPhase
): ClassifiedSegment {
  return {
    state: phase,
    confidence: CONFIDENT_MIN_BUCKET,
    spendUsd: segment.spendUsd,
  };
}

function recordTally(
  tallies: Map<string, RuleTally>,
  signal: LinguisticSignal,
  sessionId: string,
  spendUsd: number
): void {
  const existing = tallies.get(signal.ruleId);
  const tally: RuleTally = existing ?? {
    phase: signal.phase,
    cue: signal.cue,
    sessions: new Set<string>(),
    segments: 0,
    residualSpendMicro: 0,
  };
  tally.sessions.add(sessionId);
  tally.segments += 1;
  tally.residualSpendMicro += usdToMicroCents(spendUsd);
  if (!existing) {
    tallies.set(signal.ruleId, tally);
  }
}

function finalizeTallies(tallies: Map<string, RuleTally>): RuleSupport[] {
  const rules: RuleSupport[] = [];
  for (const [ruleId, tally] of tallies) {
    rules.push({
      ruleId,
      phase: tally.phase,
      cue: tally.cue,
      sessions: tally.sessions.size,
      segments: tally.segments,
      residualSpendUsd: microCentsToUsd(tally.residualSpendMicro),
    });
  }
  rules.sort((a, b) => {
    if (b.residualSpendUsd !== a.residualSpendUsd) {
      return b.residualSpendUsd - a.residualSpendUsd;
    }
    return a.ruleId < b.ruleId ? -1 : 1;
  });
  return rules;
}

function processSession(
  session: DistillSessionInput,
  tallies: Map<string, RuleTally>,
  stats: Stats
): { before: CoverageSession; after: CoverageSession } {
  const beforeSegs: ClassifiedSegment[] = [];
  const afterSegs: ClassifiedSegment[] = [];
  for (const seg of session.segments) {
    stats.segments += 1;
    stats.totalMicro += usdToMicroCents(seg.spendUsd);
    beforeSegs.push(toClassified(seg));
    const residual = isResidualSegment({
      phase: seg.state,
      confidence: seg.confidence,
    });
    const signal = residual ? detectLinguisticSignal(seg.prose) : null;
    if (residual) {
      stats.residualSegments += 1;
      stats.residualMicro += usdToMicroCents(seg.spendUsd);
    }
    if (signal) {
      stats.matchedMicro += usdToMicroCents(seg.spendUsd);
      recordTally(tallies, signal, session.sessionId, seg.spendUsd);
      afterSegs.push(relabeled(seg, signal.phase));
    } else {
      afterSegs.push(toClassified(seg));
    }
  }
  stats.totalMicro += usdToMicroCents(session.gapSpendUsd);
  const shared = { cohort: session.cohort, gapSpendUsd: session.gapSpendUsd };
  return {
    before: { sessionId: session.sessionId, segments: beforeSegs, ...shared },
    after: { sessionId: session.sessionId, segments: afterSegs, ...shared },
  };
}

export function buildDistillationReport(
  sessions: readonly DistillSessionInput[]
): DistillationReport {
  const before: CoverageSession[] = [];
  const after: CoverageSession[] = [];
  const tallies = new Map<string, RuleTally>();
  const stats: Stats = {
    segments: 0,
    residualSegments: 0,
    totalMicro: 0,
    residualMicro: 0,
    matchedMicro: 0,
  };

  for (const session of sessions) {
    const split = processSession(session, tallies, stats);
    before.push(split.before);
    after.push(split.after);
  }

  const beforeCoverage = computeCoverage(before);
  const afterCoverage = computeCoverage(after);

  return {
    sessionCount: sessions.length,
    segmentCount: stats.segments,
    residualSegmentCount: stats.residualSegments,
    totalSpendUsd: microCentsToUsd(stats.totalMicro),
    residualSpendUsd: microCentsToUsd(stats.residualMicro),
    matchedResidualSpendUsd: microCentsToUsd(stats.matchedMicro),
    before: beforeCoverage,
    after: afterCoverage,
    overallCoverageUplift:
      afterCoverage.overall.coverage - beforeCoverage.overall.coverage,
    proposedRules: finalizeTallies(tallies),
  };
}
