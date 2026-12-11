import type { BranchSession } from "@repo/api/src/types/branch";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";

export function distinctTimelineSessions(
  sessions: readonly BranchSession[]
): BranchSession[] {
  const seen = new Set<string>();
  const distinct: BranchSession[] = [];
  for (const session of sessions) {
    if (seen.has(session.sessionId)) {
      continue;
    }
    seen.add(session.sessionId);
    distinct.push(session);
  }
  return distinct;
}

export function resolveTimelineSessionFallbackCostScale(
  detail: SessionTimelineDetail,
  sessions: readonly BranchSession[]
): number {
  const branchTotal = resolveAttributedBranchCost(detail);
  if (branchTotal == null || branchTotal < 0) {
    return 1;
  }
  let stampedTotal = 0;
  let unstampedRawTotal = 0;
  for (const session of sessions) {
    if (session.evenSplitCostUsd != null) {
      stampedTotal += session.evenSplitCostUsd;
      continue;
    }
    unstampedRawTotal += session.estimatedCostUsd ?? 0;
  }
  if (unstampedRawTotal <= 0) {
    return 1;
  }
  return Math.max(0, branchTotal - stampedTotal) / unstampedRawTotal;
}

export function resolveTimelineSessionCost(
  session: BranchSession,
  fallbackScale: number,
  branchCostUnavailable: boolean
): number {
  if (session.evenSplitCostUsd != null) {
    return session.evenSplitCostUsd;
  }
  if (branchCostUnavailable) {
    return 0;
  }
  return (session.estimatedCostUsd ?? 0) * fallbackScale;
}

export function resolveTimelineSessionCostSubtotal(
  detail: SessionTimelineDetail,
  sessions: readonly BranchSession[],
  costScaleSessions: readonly BranchSession[] = sessions
): number {
  if (detail.attributedCostUsd === null) {
    return 0;
  }
  const fallbackScale = resolveTimelineSessionFallbackCostScale(
    detail,
    distinctTimelineSessions(costScaleSessions)
  );
  return distinctTimelineSessions(sessions).reduce(
    (sum, session) =>
      sum + resolveTimelineSessionCost(session, fallbackScale, false),
    0
  );
}

export function resolveKnownTimelineSessionCostSubtotal(
  detail: SessionTimelineDetail,
  sessions: readonly BranchSession[],
  costScaleSessions: readonly BranchSession[] = sessions
): number | null {
  if (!hasKnownTimelineSessionCost(detail, sessions)) {
    return null;
  }
  return resolveTimelineSessionCostSubtotal(
    detail,
    sessions,
    costScaleSessions
  );
}

function hasKnownTimelineSessionCost(
  detail: SessionTimelineDetail,
  sessions: readonly BranchSession[]
): boolean {
  if (detail.attributedCostUsd === null) {
    return false;
  }
  const distinctSessions = distinctTimelineSessions(sessions);
  if (distinctSessions.length === 0) {
    return false;
  }
  return distinctSessions.every(
    (session) =>
      session.evenSplitCostUsd != null || session.estimatedCostUsd != null
  );
}
