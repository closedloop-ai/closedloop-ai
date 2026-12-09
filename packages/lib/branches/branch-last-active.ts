import type { BranchMetricResult } from "@repo/api/src/types/branch-metrics";
import {
  type BranchMetricActivityEvidence,
  calculateBranchLastActiveMetric,
} from "./branch-list-metrics";

export type BranchLinkedSessionActivity = {
  sessionId: string;
  lastActivityAt: Date | string | null | undefined;
};

export const UNCOMPUTED_SESSION_LAST_ACTIVITY_MS = 0;

export function resolveBranchLastActiveMetric(
  branchEvents: readonly BranchMetricActivityEvidence[],
  linkedSessions: readonly BranchLinkedSessionActivity[]
): BranchMetricResult<string> {
  const branchLastActive = calculateBranchLastActiveMetric(branchEvents, false);
  if (branchLastActive.value !== null) {
    return branchLastActive;
  }
  const sessionEvents = linkedSessions.flatMap((session) => {
    const occurredAt = computedSessionLastActivityIso(session.lastActivityAt);
    return occurredAt === null
      ? []
      : [{ sourceEventId: `session:${session.sessionId}`, occurredAt }];
  });
  return sessionEvents.length === 0
    ? branchLastActive
    : calculateBranchLastActiveMetric(sessionEvents, false);
}

function computedSessionLastActivityIso(
  value: Date | string | null | undefined
): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms) || ms === UNCOMPUTED_SESSION_LAST_ACTIVITY_MS) {
    return null;
  }
  return new Date(ms).toISOString();
}
