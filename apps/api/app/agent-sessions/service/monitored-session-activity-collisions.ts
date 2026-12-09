import "server-only";

import type { BranchActivityAtom } from "@repo/api/src/types/branch-activity";
import { monitoredActivityTargetKey } from "@repo/api/src/types/monitored-activity-target";
import {
  type BranchActivityPersistResult,
  BranchActivityPersistStatus,
  persistedAtomIdentity,
} from "@/app/branches/branch-activity-evidence";
import {
  loadPersistedAtoms,
  persistBranchActivityAtomsInTransaction,
} from "@/app/branches/branch-activity-evidence-batch";
import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";
import type {
  MonitoredActivityCollisionReport,
  ResolvedActivityCandidate,
} from "./monitored-session-activity-persistence";
import { monitoredActivitySourceEventId } from "./monitored-session-activity-shared";
import type { AgentSessionUpsertTx } from "./records";

export type MonitoredActivityAtomRecord = {
  branchArtifactId: string;
  atom: BranchActivityAtom;
};

export const MONITORED_ACTIVITY_COLLISION_HANDLED_EVENT =
  "monitored_session_activity_collision_handled";

const collisionHandledEvent = createThrottledMonitoredEvent("warn");

export const monitoredActivityCollisionHandledThrottle =
  collisionHandledEvent.throttle;

export async function persistMonitoredEventIdCollisions(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; receivedAt: Date },
  records: readonly MonitoredActivityAtomRecord[],
  results: readonly BranchActivityPersistResult[]
): Promise<{ results: BranchActivityPersistResult[]; collided: number[] }> {
  const conflicted = records.flatMap((_, index) =>
    results[index]?.status === BranchActivityPersistStatus.Conflict
      ? [index]
      : []
  );
  if (conflicted.length === 0) {
    return { results: [...results], collided: [] };
  }
  const stored = await loadPersistedAtoms(
    tx,
    input.organizationId,
    conflicted.map((index) => records[index])
  );
  const reindexed = conflicted.filter((index) => {
    const { atom, branchArtifactId } = records[index];
    const row = stored.get(
      persistedAtomIdentity({
        branchArtifactId,
        source: atom.source,
        sourceEventId: atom.sourceEventId,
      })
    );
    const occurredAtMs = Date.parse(atom.occurredAt);
    return (
      row !== undefined &&
      Number.isFinite(occurredAtMs) &&
      (row.occurredAt.getTime() !== occurredAtMs ||
        (row.activityKind ?? null) !== (atom.kind ?? null))
    );
  });
  if (reindexed.length === 0) {
    return { results: [...results], collided: [] };
  }
  const separate = await persistBranchActivityAtomsInTransaction(tx, {
    organizationId: input.organizationId,
    receivedAt: input.receivedAt,
    records: reindexed.map((index) => collisionRecord(records[index])),
  });
  const settled = [...results];
  const collided: number[] = [];
  for (const [position, index] of reindexed.entries()) {
    const result = separate[position];
    settled[index] = result;
    if (result.status === BranchActivityPersistStatus.Inserted) {
      collided.push(index);
    }
  }
  return { results: settled, collided };
}

export function monitoredActivityCollisionReport(
  sessionArtifactId: string,
  resolved: ResolvedActivityCandidate,
  reason: MonitoredActivityCollisionReport["reason"]
): MonitoredActivityCollisionReport {
  return {
    reason,
    sessionArtifactId,
    branchArtifactId: resolved.target.branchArtifactId,
    target: monitoredActivityTargetKey(resolved.candidate.target),
  };
}

export function reportMonitoredActivityCollisions(
  organizationId: string,
  reports: readonly MonitoredActivityCollisionReport[]
): void {
  for (const { reason, ...fields } of reports) {
    collisionHandledEvent.report(
      `${organizationId}\u0000${reason}`,
      {
        event: MONITORED_ACTIVITY_COLLISION_HANDLED_EVENT,
        payload: { organizationId, reason },
      },
      fields
    );
  }
}

function collisionRecord(
  record: MonitoredActivityAtomRecord
): MonitoredActivityAtomRecord {
  return {
    branchArtifactId: record.branchArtifactId,
    atom: {
      ...record.atom,
      sourceEventId: monitoredActivitySourceEventId(
        "monitored_session_v2_collision",
        record.atom.sourceEventId,
        new Date(record.atom.occurredAt).toISOString(),
        record.atom.kind ?? ""
      ),
    },
  };
}
