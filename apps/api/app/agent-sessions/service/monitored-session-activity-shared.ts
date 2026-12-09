import { createHash } from "node:crypto";
import {
  type MonitoredActivityTarget,
  monitoredActivityTargetKey,
} from "@repo/api/src/types/monitored-activity-target";
import {
  ArtifactRefTargetKind,
  isValidPullRequestNumber,
} from "@repo/api/src/types/session-artifact-link";
import type { SyncedMonitoredSessionActivityEvent } from "@repo/api/src/types/session-monitored-activity";

export type MonitoredActivityCandidate = {
  target: MonitoredActivityTarget;
  event: SyncedMonitoredSessionActivityEvent;
  transportOnly: boolean;
};

export type ResolvedActivityTarget = {
  branchArtifactId: string;
  pullRequestDetailId: string | null;
};

export function uniqueMonitoredActivityTargets<
  T extends MonitoredActivityTarget,
>(targets: readonly T[]): T[] {
  return [
    ...new Map(
      targets.map((target) => [monitoredActivityTargetKey(target), target])
    ).values(),
  ].sort((left, right) =>
    monitoredActivityTargetKey(left).localeCompare(
      monitoredActivityTargetKey(right)
    )
  );
}

export function isValidMonitoredActivityTarget(
  target: MonitoredActivityTarget
): boolean {
  return (
    target.kind === ArtifactRefTargetKind.Branch ||
    isValidPullRequestNumber(target.prNumber)
  );
}

export function monitoredActivityDigest(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

export function monitoredActivitySourceEventId(
  prefix: string,
  ...parts: string[]
): string {
  return `${prefix}:${monitoredActivityDigest(...parts)}`;
}

export function monitoredActivityCandidateIdentity(
  candidate: MonitoredActivityCandidate
): string {
  return `${monitoredActivityTargetKey(candidate.target)}\u0000${candidate.event.sourceEventId}`;
}
