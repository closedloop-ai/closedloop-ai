import type { BranchLifecyclePhaseSegment } from "@repo/api/src/types/branch";
import { deriveBranchLifecyclePhaseSegments } from "@repo/lib/branches/branch-lifecycle-phase";
import type { BranchLifecycleEventRow } from "../database/branch-reads.js";

export function lifecyclePhaseSegmentsBySession(
  rows: BranchLifecycleEventRow[]
): Map<string, BranchLifecyclePhaseSegment[]> {
  const evidenceBySession = new Map<string, BranchLifecycleSessionEvidence>();
  for (const row of rows) {
    const existing = evidenceBySession.get(row.sessionId);
    const sessionEvidence = existing ?? {
      events: [],
      sessionStartedAt: row.sessionStartedAt,
      sessionEndedAt: row.sessionEndedAt,
    };
    sessionEvidence.events.push({
      kind: row.kind,
      ...(row.observedAt ? { observedAt: row.observedAt } : {}),
      ...(row.evidenceId ? { evidenceId: row.evidenceId } : {}),
    });
    if (!existing) {
      evidenceBySession.set(row.sessionId, sessionEvidence);
    }
  }

  const phaseSegmentsBySession = new Map<
    string,
    BranchLifecyclePhaseSegment[]
  >();
  for (const [sessionId, evidence] of evidenceBySession) {
    const phaseSegments = deriveBranchLifecyclePhaseSegments(evidence);
    if (phaseSegments.length > 0) {
      phaseSegmentsBySession.set(sessionId, phaseSegments);
    }
  }
  return phaseSegmentsBySession;
}

type BranchLifecycleSessionEvidence = {
  events: {
    kind: BranchLifecycleEventRow["kind"];
    observedAt?: string;
    evidenceId?: string;
  }[];
  sessionStartedAt: string | null;
  sessionEndedAt: string | null;
};
