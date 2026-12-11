import type { CloudReadLaneNotApplicableReason } from "./cloud-read-lane-applicability.js";
import type {
  SyncBurndownSnapshot,
  SyncLaneBurndown,
  SyncLaneId,
} from "./sync-burndown-contract.js";
import {
  isSyncLaneId,
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
} from "./sync-burndown-contract.js";

export type CloudReadLaneReadiness = {
  lane: string;
  state: SyncLaneDrainState;
  itemsRemaining: number | null;
  itemsRemainingIsLowerBound: boolean;
  deadLetteredCount: number;
  deadLetteredBasis: SyncLaneDeadLetteredBasis;
  resumeBlocked: boolean;
  unmeasuredRows: number;
  notApplicableReason?: CloudReadLaneNotApplicableReason | null;
  parkedCount?: number | null;
};

export type CloudReadReadinessSnapshot = {
  sampledAtIso: string | null;
  importComplete: boolean;
  lanes: readonly CloudReadLaneReadiness[];
};

export function unknownCloudReadReadiness(): CloudReadReadinessSnapshot {
  return {
    sampledAtIso: null,
    importComplete: false,
    lanes: [],
  };
}

export function projectCloudReadReadiness(input: {
  importComplete: boolean;
  snapshot: SyncBurndownSnapshot | null;
  notApplicableReason?: (
    lane: SyncLaneId
  ) => CloudReadLaneNotApplicableReason | null;
}): CloudReadReadinessSnapshot {
  if (!input.snapshot) {
    return unknownCloudReadReadiness();
  }
  const resolveReason = input.notApplicableReason;
  return {
    sampledAtIso: input.snapshot.sampledAtIso,
    importComplete: input.importComplete,
    lanes: input.snapshot.lanes.map((lane) =>
      projectLane(lane, resolveReason?.(lane.lane) ?? null)
    ),
  };
}

export function isCloudReadBacklogDrained(
  snapshot: CloudReadReadinessSnapshot
): boolean {
  return (
    snapshot.lanes.length > 0 &&
    snapshot.lanes.every((lane) => lane.state === SyncLaneDrainState.Drained)
  );
}

export function totalCloudReadItemsRemaining(
  snapshot: CloudReadReadinessSnapshot
): number | null {
  if (snapshot.lanes.length === 0) {
    return null;
  }
  let total = 0;
  for (const lane of snapshot.lanes) {
    if (lane.itemsRemaining === null) {
      return null;
    }
    total += lane.itemsRemaining;
  }
  return total;
}

export const CloudReadDeadLetteredBasis = {
  Measured: "measured",
  PartiallyUnmeasured: "partially_unmeasured",
  Unmeasured: "unmeasured",
} as const;
export type CloudReadDeadLetteredBasis =
  (typeof CloudReadDeadLetteredBasis)[keyof typeof CloudReadDeadLetteredBasis];

export type CloudReadDeadLettered = {
  count: number;
  basis: CloudReadDeadLetteredBasis;
};

export function totalCloudReadDeadLettered(
  snapshot: CloudReadReadinessSnapshot
): CloudReadDeadLettered {
  let count = 0;
  let established = 0;
  let unread = 0;
  for (const lane of snapshot.lanes) {
    count += lane.deadLetteredCount;
    if (lane.deadLetteredBasis === SyncLaneDeadLetteredBasis.Unmeasured) {
      unread += 1;
    } else {
      established += 1;
    }
  }
  return { count, basis: reconcileDeadLetteredBasis(established, unread) };
}

export function hasCloudReadDeadLetters(
  snapshot: CloudReadReadinessSnapshot
): boolean {
  return snapshot.lanes.some(
    (lane) =>
      lane.state === SyncLaneDrainState.DrainedWithDeadLetters ||
      lane.deadLetteredCount > 0
  );
}

function projectLane(
  lane: SyncLaneBurndown,
  notApplicableReason: CloudReadLaneNotApplicableReason | null
): CloudReadLaneReadiness {
  return {
    lane: lane.lane,
    state: lane.state,
    itemsRemaining: lane.itemsRemaining,
    itemsRemainingIsLowerBound: lane.itemsRemainingIsLowerBound,
    deadLetteredCount: lane.deadLetteredCount,
    deadLetteredBasis: lane.deadLetteredBasis,
    resumeBlocked: lane.resumeBlocked,
    unmeasuredRows: lane.unmeasuredRows,
    notApplicableReason,
    parkedCount: lane.parkedCount ?? null,
  };
}

export function cloudReadLaneOwesWork(lane: {
  itemsRemaining: number | null;
  deadLetteredCount: number;
  unmeasuredRows: number;
}): boolean {
  return (
    lane.itemsRemaining === null ||
    lane.itemsRemaining > 0 ||
    lane.deadLetteredCount > 0 ||
    lane.unmeasuredRows > 0
  );
}

export const CloudSyncBacklogState = {
  Unknown: "unknown",
  Outstanding: "outstanding",
  Abandoned: "abandoned",
  Drained: "drained",
} as const;
export type CloudSyncBacklogState =
  (typeof CloudSyncBacklogState)[keyof typeof CloudSyncBacklogState];

export type CloudSyncLaneRemainder = {
  lane: string;
  itemsRemaining: number;
  itemsRemainingIsLowerBound: boolean;
};

export type CloudSyncBacklog = {
  state: CloudSyncBacklogState;
  itemsRemaining: number | null;
  itemsRemainingIsLowerBound: boolean;
  laneRemainders: readonly CloudSyncLaneRemainder[];
  laneReadinessUnattested: boolean;
  deadLetteredCount: number;
  deadLetteredBasis: CloudReadDeadLetteredBasis;
};

export type ResolveCloudSyncBacklogOptions = {
  strictLaneReadiness?: boolean;
};

export function resolveCloudSyncBacklog(
  snapshot: CloudReadReadinessSnapshot | null,
  options: ResolveCloudSyncBacklogOptions = {}
): CloudSyncBacklog {
  const unknown: CloudSyncBacklog = {
    state: CloudSyncBacklogState.Unknown,
    itemsRemaining: null,
    itemsRemainingIsLowerBound: false,
    laneRemainders: [],
    laneReadinessUnattested: false,
    deadLetteredCount: 0,
    deadLetteredBasis: CloudReadDeadLetteredBasis.Unmeasured,
  };
  if (
    snapshot === null ||
    snapshot.sampledAtIso === null ||
    snapshot.lanes.length === 0
  ) {
    return unknown;
  }
  const itemsRemaining = totalCloudReadItemsRemaining(snapshot);
  const deadLettered = totalCloudReadDeadLettered(snapshot);
  const itemsRemainingIsLowerBound = snapshot.lanes.some(
    (lane) => lane.itemsRemainingIsLowerBound
  );
  const totals = {
    itemsRemaining,
    itemsRemainingIsLowerBound,
    laneRemainders: options.strictLaneReadiness
      ? cloudSyncLaneRemainders(snapshot)
      : [],
    laneReadinessUnattested: false,
    deadLetteredCount: deadLettered.count,
    deadLetteredBasis: deadLettered.basis,
  };
  if (itemsRemaining === null || snapshot.lanes.some(laneHasUnclassifiedRows)) {
    return { ...totals, state: CloudSyncBacklogState.Unknown };
  }
  if (!snapshot.importComplete) {
    return resolveImportPendingBacklog({ ...totals, itemsRemaining });
  }
  if (
    options.strictLaneReadiness &&
    itemsRemaining === 0 &&
    !isCloudReadBacklogDrained(snapshot) &&
    !everyLaneFinishedWithDeadLetters(snapshot)
  ) {
    return {
      ...totals,
      state: CloudSyncBacklogState.Unknown,
      laneReadinessUnattested: cloudReadLaneReadinessIsFinal(snapshot),
    };
  }
  if (
    itemsRemaining === 0 &&
    snapshot.lanes.some(
      (lane) =>
        cloudReadLaneResumeBlocked(lane) || cloudReadLaneUnmeasured(lane)
    )
  ) {
    return { ...totals, state: CloudSyncBacklogState.Unknown };
  }
  if (!snapshot.lanes.some(cloudReadLaneOwesWork)) {
    return { ...totals, state: CloudSyncBacklogState.Drained };
  }
  if (itemsRemaining > 0) {
    return { ...totals, state: CloudSyncBacklogState.Outstanding };
  }
  return { ...totals, state: CloudSyncBacklogState.Abandoned };
}

const CLOUD_READ_LANE_STATE_IS_LIVE: Record<SyncLaneDrainState, boolean> = {
  [SyncLaneDrainState.NeverStarted]: false,
  [SyncLaneDrainState.IdleNotRunning]: false,
  [SyncLaneDrainState.Draining]: true,
  [SyncLaneDrainState.DrainedWithDeadLetters]: true,
  [SyncLaneDrainState.RemainingUnknown]: true,
  [SyncLaneDrainState.Drained]: true,
};

function cloudReadLaneResumeBlocked(lane: CloudReadLaneReadiness): boolean {
  return lane.resumeBlocked && CLOUD_READ_LANE_STATE_IS_LIVE[lane.state];
}

function cloudReadLaneUnmeasured(lane: CloudReadLaneReadiness): boolean {
  return (
    lane.deadLetteredBasis === SyncLaneDeadLetteredBasis.Unmeasured &&
    lane.state === SyncLaneDrainState.RemainingUnknown
  );
}

function laneHasUnclassifiedRows(lane: CloudReadLaneReadiness): boolean {
  return lane.unmeasuredRows > 0;
}

function resolveImportPendingBacklog(totals: {
  itemsRemaining: number;
  itemsRemainingIsLowerBound: boolean;
  laneRemainders: readonly CloudSyncLaneRemainder[];
  laneReadinessUnattested: boolean;
  deadLetteredCount: number;
  deadLetteredBasis: CloudReadDeadLetteredBasis;
}): CloudSyncBacklog {
  return {
    ...totals,
    itemsRemainingIsLowerBound: true,
    laneRemainders: totals.laneRemainders.map((remainder) => ({
      ...remainder,
      itemsRemainingIsLowerBound: true,
    })),
    state:
      totals.itemsRemaining > 0
        ? CloudSyncBacklogState.Outstanding
        : CloudSyncBacklogState.Unknown,
  };
}

export function cloudSyncLaneRemainders(
  snapshot: CloudReadReadinessSnapshot
): readonly CloudSyncLaneRemainder[] {
  const remainders: CloudSyncLaneRemainder[] = [];
  for (const lane of snapshot.lanes) {
    if (lane.itemsRemaining !== null && lane.itemsRemaining > 0) {
      remainders.push({
        lane: lane.lane,
        itemsRemaining: lane.itemsRemaining,
        itemsRemainingIsLowerBound: lane.itemsRemainingIsLowerBound,
      });
    }
  }
  return remainders.sort(
    (a, b) => canonicalLaneIndex(a.lane) - canonicalLaneIndex(b.lane)
  );
}

function canonicalLaneIndex(lane: string): number {
  const index = isSyncLaneId(lane) ? SYNC_LANE_IDS.indexOf(lane) : -1;
  return index === -1 ? SYNC_LANE_IDS.length : index;
}

function everyLaneFinishedWithDeadLetters(
  snapshot: CloudReadReadinessSnapshot
): boolean {
  return (
    snapshot.lanes.some(
      (lane) => lane.state === SyncLaneDrainState.DrainedWithDeadLetters
    ) &&
    snapshot.lanes.every(
      (lane) =>
        lane.state === SyncLaneDrainState.Drained ||
        lane.state === SyncLaneDrainState.DrainedWithDeadLetters
    )
  );
}

export function cloudReadLaneReadinessIsFinal(
  snapshot: CloudReadReadinessSnapshot
): boolean {
  return snapshot.lanes.every(
    (lane) =>
      lane.state === SyncLaneDrainState.Drained ||
      (lane.notApplicableReason ?? null) !== null
  );
}

function reconcileDeadLetteredBasis(
  established: number,
  unread: number
): CloudReadDeadLetteredBasis {
  if (established === 0) {
    return CloudReadDeadLetteredBasis.Unmeasured;
  }
  return unread === 0
    ? CloudReadDeadLetteredBasis.Measured
    : CloudReadDeadLetteredBasis.PartiallyUnmeasured;
}
