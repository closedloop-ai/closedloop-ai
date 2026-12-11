import type { CloudReadReadinessSnapshot } from "../../src/shared/cloud-read-readiness-contract.js";
import { projectCloudReadReadiness } from "../../src/shared/cloud-read-readiness-contract.js";
import {
  OldestPendingBasis,
  type SyncBurndownSnapshot,
  type SyncLaneBurndown,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
  SyncLaneRemainderBasis,
} from "../../src/shared/sync-burndown-contract.js";

export function burndownLane(
  overrides: Partial<SyncLaneBurndown> = {}
): SyncLaneBurndown {
  return {
    lane: SyncLaneId.SessionMetadata,
    state: SyncLaneDrainState.Drained,
    resumeBlocked: false,
    itemsRemaining: 0,
    itemsRemainingIsLowerBound: false,
    readyItemsRemaining: null,
    unmeasuredRows: 0,
    bytesRemaining: 0,
    chunksRemaining: null,
    deadLetteredCount: 0,
    deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    remainderBasis: SyncLaneRemainderBasis.Counted,
    oldestPendingSinceIso: null,
    oldestPendingBasis: OldestPendingBasis.EnqueuedAt,
    oldestPendingAgeMs: null,
    tracksDurableCursor: true,
    durableCursorValue: null,
    durableCursorWrittenAtIso: null,
    durableCursorAgeMs: null,
    workCompletedSincePrevious: 0,
    bytesSentSincePrevious: 0,
    ...overrides,
  };
}

export function burndownSnapshot(
  lanes: readonly SyncLaneBurndown[]
): SyncBurndownSnapshot {
  return { sampledAtIso: "2026-08-07T12:00:00.000Z", lanes };
}

export function projectConsentedReadiness(
  input: Parameters<typeof projectCloudReadReadiness>[0]
): CloudReadReadinessSnapshot {
  return projectCloudReadReadiness(input);
}
