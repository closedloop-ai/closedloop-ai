import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import {
  IDLE_PHASE_KEY,
  OTHER_PHASE_KEY,
} from "../sessions/activity-segment-aggregation";
import { microCentsToUsd, usdToMicroCents } from "./activity-attribution";

export const BRANCH_ACTIVITY_ORDER = [
  "explore",
  "plan",
  "implement",
  "review",
  "validate",
  "rework",
  "other",
  "idle",
] as const;

export const UNATTRIBUTED_KEY = "unattributed";

const NON_ACTIVE_PHASES = new Set<string>([
  OTHER_PHASE_KEY,
  IDLE_PHASE_KEY,
  UNATTRIBUTED_KEY,
]);

export type BranchActivityAggregate = {
  phase: string;
  costUsd: number | null;
  inputTokens: number;
  outputTokens: number;
  segmentCount: number;
  sessionCount: number;
};

export type BranchActivityRollup = {
  activities: BranchActivityAggregate[];
  unattributed: BranchActivityAggregate;
  totalCostUsd: number | null;
  hasAnySegments: boolean;
};

type MutableAggregate = {
  phase: string;
  microCents: number;
  anyPriced: boolean;
  inputTokens: number;
  outputTokens: number;
  segmentCount: number;
  sessions: Set<string>;
};

function normalizePhase(phase: string): string {
  return phase.trim().toLowerCase();
}

function branchDivisor(session: BranchPageDetail["sessions"][number]): number {
  return session.branchCount != null && session.branchCount > 0
    ? session.branchCount
    : 1;
}

function taxonomyRank(phase: string): number {
  const index = BRANCH_ACTIVITY_ORDER.indexOf(
    phase as (typeof BRANCH_ACTIVITY_ORDER)[number]
  );
  return index === -1 ? BRANCH_ACTIVITY_ORDER.length : index;
}

export function rollupBranchActivity(
  detail: Pick<
    BranchPageDetail,
    "attributedCostUsd" | "estimatedCostUsd" | "sessions"
  >
): BranchActivityRollup {
  const byPhase = new Map<string, MutableAggregate>();
  let hasAnySegments = false;
  let attributedInputTokens = 0;
  let attributedOutputTokens = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  const dedupedSessions = dedupeSessionsById(detail.sessions);

  for (const session of dedupedSessions) {
    totalInputTokens += session.inputTokens;
    totalOutputTokens += session.outputTokens;

    const segments = session.activitySegments;
    if (segments == null || segments.length === 0) {
      continue;
    }
    hasAnySegments = true;
    const divisor = branchDivisor(session);

    for (const segment of segments) {
      const phase = normalizePhase(segment.phase);
      const agg =
        byPhase.get(phase) ??
        ({
          phase,
          microCents: 0,
          anyPriced: false,
          inputTokens: 0,
          outputTokens: 0,
          segmentCount: 0,
          sessions: new Set<string>(),
        } satisfies MutableAggregate);
      byPhase.set(phase, agg);
      agg.segmentCount += 1;
      agg.sessions.add(session.sessionId);
      agg.inputTokens += segment.inputTokens;
      agg.outputTokens += segment.outputTokens;
      attributedInputTokens += segment.inputTokens;
      attributedOutputTokens += segment.outputTokens;
      if (segment.costUsd != null) {
        agg.microCents += usdToMicroCents(segment.costUsd / divisor);
        agg.anyPriced = true;
      }
    }
  }

  let activities = [...byPhase.values()].map(finalizeAggregate).sort((a, b) => {
    const rankDelta = taxonomyRank(a.phase) - taxonomyRank(b.phase);
    return rankDelta === 0 ? a.phase.localeCompare(b.phase) : rankDelta;
  });

  const totalCostUsd = resolveAttributedBranchCost(detail);
  let activityCostUsd = activities.reduce(
    (sum, activity) => sum + (activity.costUsd ?? 0),
    0
  );
  if (
    totalCostUsd != null &&
    activityCostUsd > totalCostUsd &&
    activityCostUsd > 0
  ) {
    const scale = totalCostUsd / activityCostUsd;
    activities = activities.map((activity) => ({
      ...activity,
      costUsd: activity.costUsd == null ? null : activity.costUsd * scale,
    }));
    activityCostUsd = totalCostUsd;
  }
  const unattributedCostUsd =
    totalCostUsd == null ? null : Math.max(0, totalCostUsd - activityCostUsd);

  const unattributed: BranchActivityAggregate = {
    phase: UNATTRIBUTED_KEY,
    costUsd: unattributedCostUsd,
    inputTokens: Math.max(0, totalInputTokens - attributedInputTokens),
    outputTokens: Math.max(0, totalOutputTokens - attributedOutputTokens),
    segmentCount: 0,
    sessionCount: dedupedSessions.filter(
      (session) =>
        session.activitySegments == null ||
        session.activitySegments.length === 0
    ).length,
  };

  return { activities, unattributed, totalCostUsd, hasAnySegments };
}

function dedupeSessionsById(
  sessions: BranchPageDetail["sessions"]
): BranchPageDetail["sessions"] {
  const seen = new Set<string>();
  return sessions.filter((session) => {
    if (seen.has(session.sessionId)) {
      return false;
    }
    seen.add(session.sessionId);
    return true;
  });
}

function finalizeAggregate(agg: MutableAggregate): BranchActivityAggregate {
  return {
    phase: agg.phase,
    costUsd: agg.anyPriced ? microCentsToUsd(agg.microCents) : null,
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    segmentCount: agg.segmentCount,
    sessionCount: agg.sessions.size,
  };
}

export function isActiveActivityPhase(phase: string): boolean {
  return !NON_ACTIVE_PHASES.has(normalizePhase(phase));
}
