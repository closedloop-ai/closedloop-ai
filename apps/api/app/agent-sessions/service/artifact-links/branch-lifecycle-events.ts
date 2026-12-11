import type { SyncedBranchLifecycleEvent } from "@repo/api/src/types/session-artifact-link";
import { syncedBranchLifecycleEventSchema } from "@repo/api/src/types/session-artifact-link";
import { parseJsonObject } from "@/lib/json-schema";
import { parseJsonArray } from "../coercion";

export function readBranchLifecycleEventsFromMetadata(
  metadata: unknown
): SyncedBranchLifecycleEvent[] {
  return parseJsonArray<SyncedBranchLifecycleEvent>(
    parseJsonObject(metadata)?.branchLifecycleEvents,
    syncedBranchLifecycleEventSchema
  );
}

export function mergeBranchLifecycleEvents(
  ...groups: readonly (readonly SyncedBranchLifecycleEvent[] | undefined)[]
): SyncedBranchLifecycleEvent[] {
  const byEvidenceId = new Map<string, SyncedBranchLifecycleEvent>();
  const evidenceOrder: string[] = [];
  const evidencelessOrder: SyncedBranchLifecycleEvent[] = [];
  const seenEvidenceless = new Set<string>();
  for (const group of groups) {
    for (const event of group ?? []) {
      if (event.evidenceId === undefined) {
        const key = branchLifecycleEventKey(event);
        if (!seenEvidenceless.has(key)) {
          seenEvidenceless.add(key);
          evidencelessOrder.push(event);
        }
        continue;
      }
      if (!byEvidenceId.has(event.evidenceId)) {
        evidenceOrder.push(event.evidenceId);
      }
      byEvidenceId.set(event.evidenceId, event);
    }
  }
  const merged: SyncedBranchLifecycleEvent[] = [...evidencelessOrder];
  for (const evidenceId of evidenceOrder) {
    const event = byEvidenceId.get(evidenceId);
    if (event) {
      merged.push(event);
    }
  }
  return merged.sort(compareBranchLifecycleEvents);
}

function branchLifecycleEventKey(event: SyncedBranchLifecycleEvent): string {
  return `${event.kind}|${event.observedAt ?? ""}|${event.evidenceId ?? ""}`;
}

function compareBranchLifecycleEvents(
  left: SyncedBranchLifecycleEvent,
  right: SyncedBranchLifecycleEvent
): number {
  const leftTime = timestampSortValue(left.observedAt);
  const rightTime = timestampSortValue(right.observedAt);
  if (leftTime !== rightTime) {
    return leftTime < rightTime ? -1 : 1;
  }
  return branchLifecycleEventKey(left).localeCompare(
    branchLifecycleEventKey(right)
  );
}

function timestampSortValue(value: string | undefined): number {
  if (!value) {
    return Number.POSITIVE_INFINITY;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}
