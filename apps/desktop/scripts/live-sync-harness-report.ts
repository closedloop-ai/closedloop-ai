import {
  SyncLane,
  SyncOutcome,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import type { DesktopSyncBatchEventInput } from "../src/main/telemetry/app-otel-runtime.js";
import {
  type SyncLaneDrainState,
  SyncLaneDrainState as SyncLaneDrainStateValues,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";

export const HARNESS_DRIVES_LANE: Record<SyncLaneId, boolean> = {
  [SyncLaneId.SessionMetadata]: true,
  [SyncLaneId.InvocationParts]: true,
  [SyncLaneId.ComponentInventory]: true,
  [SyncLaneId.TranscriptArchive]: false,
};

const HARNESS_LANE_COUNT =
  Object.values(HARNESS_DRIVES_LANE).filter(Boolean).length;

export type LiveSyncCounts = {
  sessions: number;
  events: number;
};

export const UNATTRIBUTED_LANE = "unattributed" as const;

export type LiveSyncLaneTally = {
  lane: SyncLane | typeof UNATTRIBUTED_LANE;
  accepted: number;
  rejected: number;
  deferred: number;
  deadLettered: number;
  reasons: string[];
};

export type LiveSyncLaneRemainder = {
  lane: SyncLaneId;
  state: SyncLaneDrainState;
  itemsRemaining: number | null;
};

export type LiveSyncHarnessReport = {
  sessionLaneDrained: boolean;
  durationMs: number;
  budgetMs: number;
  sessionsDelivered: number;
  lanes: LiveSyncLaneTally[];
  deadLetters: {
    sessions: number;
    components: number;
    invocationParts: number;
  };
  syncFailures: string[];
  rejectedDetails: string[];
  laneRemainders: LiveSyncLaneRemainder[];
  corpus: LiveSyncCounts;
  cloud: LiveSyncCounts | null;
};

function totalAcross(
  lanes: readonly LiveSyncLaneTally[],
  field: "accepted" | "rejected" | "deadLettered"
): number {
  return lanes.reduce((total, tally) => total + tally[field], 0);
}

function distinctReasons(lanes: readonly LiveSyncLaneTally[]): string[] {
  return [...new Set(lanes.flatMap((tally) => tally.reasons))];
}

function nameSome(values: readonly string[], limit = 5): string {
  if (values.length <= limit) {
    return values.join(", ");
  }
  return `${values.slice(0, limit).join(", ")} (+${values.length - limit} more)`;
}

function rejectionDetail(report: LiveSyncHarnessReport): string {
  const parts: string[] = [];
  const reasons = distinctReasons(report.lanes);
  if (reasons.length > 0) {
    parts.push(`reasons: ${nameSome(reasons)}`);
  }
  if (report.rejectedDetails.length > 0) {
    parts.push(`server detail: ${nameSome(report.rejectedDetails)}`);
  }
  return parts.length > 0 ? parts.join("; ") : "the server sent no reason";
}

function countsViolations(report: LiveSyncHarnessReport): string[] {
  if (report.cloud === null) {
    return [
      "The cloud-side counts were not measured, so this run proves nothing about " +
        `whether the corpus arrived (local store held ${report.corpus.sessions} session(s) ` +
        `and ${report.corpus.events} event(s)).`,
    ];
  }
  const violations: string[] = [];
  if (report.cloud.sessions !== report.corpus.sessions) {
    violations.push(
      `The cloud stored ${report.cloud.sessions} session(s); the corpus holds ${report.corpus.sessions}.`
    );
  }
  if (report.cloud.events !== report.corpus.events) {
    violations.push(
      `The cloud stored ${report.cloud.events} session event(s); the corpus holds ${report.corpus.events}.`
    );
  }
  return violations;
}

export function laneRemainderIsDrained(
  remainder: LiveSyncLaneRemainder
): boolean {
  return remainder.state === SyncLaneDrainStateValues.Drained;
}

export function allHarnessLanesDrained(
  remainders: readonly LiveSyncLaneRemainder[]
): boolean {
  return (
    remainders.length === HARNESS_LANE_COUNT &&
    remainders.every(laneRemainderIsDrained)
  );
}

function laneViolations(report: LiveSyncHarnessReport): string[] {
  if (report.laneRemainders.length === 0) {
    return [
      "No burn-down sample completed, so no lane's queue depth was measured — " +
        "this run cannot say whether any lane still owes the cloud work.",
    ];
  }
  return report.laneRemainders
    .filter((remainder) => !laneRemainderIsDrained(remainder))
    .map(
      (remainder) =>
        `Lane ${remainder.lane} did not finish: state ${remainder.state}, ` +
        `${remainder.itemsRemaining ?? "an unmeasured number of"} item(s) still owed` +
        `${deferredDetail(report, remainder.lane)}.`
    );
}

export function collectLiveSyncViolations(
  report: LiveSyncHarnessReport
): string[] {
  const violations: string[] = [];

  if (!report.sessionLaneDrained) {
    violations.push(
      `The session lane did not drain within the ${report.budgetMs}ms budget ` +
        `(gave up after ${report.durationMs}ms, ${report.sessionsDelivered} session(s) delivered).`
    );
  }

  const rejected = totalAcross(report.lanes, "rejected");
  if (rejected > 0) {
    violations.push(
      `${rejected} batch(es) were rejected — ${rejectionDetail(report)}.`
    );
  }

  const deadLettered =
    report.deadLetters.sessions +
    report.deadLetters.components +
    report.deadLetters.invocationParts;
  if (deadLettered > 0) {
    violations.push(
      `${deadLettered} row(s) were dead-lettered (${report.deadLetters.sessions} session(s), ` +
        `${report.deadLetters.components} component row(s), ` +
        `${report.deadLetters.invocationParts} invocation part(s)).`
    );
  }

  violations.push(...laneViolations(report));

  if (report.syncFailures.length > 0) {
    violations.push(
      `The lane reported ${report.syncFailures.length} distinct sync failure(s): ` +
        `${nameSome(report.syncFailures, 3)}.`
    );
  }

  violations.push(...countsViolations(report));

  return violations;
}

export function syncTickFailureMessage(entry: {
  level: string;
  message: string;
}): string | null {
  return entry.level === "warn" && entry.message.startsWith("sync failed:")
    ? entry.message
    : null;
}

export function serverRejectionDetail(message: string): string | null {
  return SERVER_DETAIL_PATTERN.exec(message)?.[1] ?? null;
}

const SERVER_DETAIL_PATTERN = /\(server detail: ([^)]*)\)/;

export type LiveSyncObservations = {
  lanes: Map<LiveSyncLaneTally["lane"], LiveSyncLaneTally>;
  syncFailures: string[];
  rejectedDetails: string[];
};

export type LiveSyncLogSource = {
  setOnChange(listener: (entries: readonly LiveSyncLogEntry[]) => void): void;
};

export type LiveSyncLogEntry = {
  level: string;
  message: string;
};

export function observeGatewayLog(
  logger: LiveSyncLogSource,
  observations: LiveSyncObservations
): () => void {
  logger.setOnChange((entries) => {
    const entry = entries.at(-1);
    if (!entry) {
      return;
    }
    const failure = syncTickFailureMessage(entry);
    if (failure && !observations.syncFailures.includes(failure)) {
      observations.syncFailures.push(failure);
    }
    const detail = serverRejectionDetail(entry.message);
    if (detail) {
      observations.rejectedDetails.push(detail);
    }
  });
  return () => logger.setOnChange(() => undefined);
}

export function tallySyncBatch(
  observations: LiveSyncObservations,
  input: DesktopSyncBatchEventInput
): void {
  const lane = input.lane ?? UNATTRIBUTED_LANE;
  let tally = observations.lanes.get(lane);
  if (!tally) {
    tally = {
      lane,
      accepted: 0,
      rejected: 0,
      deferred: 0,
      deadLettered: 0,
      reasons: [],
    };
    observations.lanes.set(lane, tally);
  }
  if (input.outcome === SyncOutcome.Success) {
    tally.accepted += 1;
    return;
  }
  if (isRetriedSessionMissing(input)) {
    tally.deferred += 1;
    return;
  }
  if (input.outcome === SyncOutcome.DeadLetter) {
    tally.deadLettered += 1;
  } else {
    tally.rejected += 1;
  }
  if (input.reason) {
    tally.reasons.push(input.reason);
  }
}

function isRetriedSessionMissing(input: DesktopSyncBatchEventInput): boolean {
  return (
    input.lane === SyncLane.InvocationParts &&
    input.outcome === SyncOutcome.Failure &&
    input.reason === SyncReason.SessionMissing
  );
}

function deferredDetail(
  report: LiveSyncHarnessReport,
  lane: SyncLaneId
): string {
  const deferred = report.lanes.find((tally) => tally.lane === lane)?.deferred;
  return deferred
    ? `; ${deferred} send(s) deferred — reason: ${SyncReason.SessionMissing}`
    : "";
}
