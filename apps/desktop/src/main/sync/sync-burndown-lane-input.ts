import type {
  OldestPendingBasis,
  SyncLaneDeadLetteredBasis,
  SyncLaneId,
  SyncLaneRemainderBasis,
} from "../../shared/sync-burndown-contract.js";

export type LaneActivity = {
  workCompleted: number;
  bytesSent: number | null;
  queueRowsCleared?: number | null;
};

export type SyncBurndownLaneInput = {
  lane: SyncLaneId;
  running: boolean;
  itemsRemaining: number | null;
  itemsRemainingIsLowerBound?: boolean;
  readyItemsRemaining?: number | null;
  unmeasuredRows?: number;
  bytesRemaining: number | null;
  chunksRemaining: number | null;
  deadLetteredCount: number;
  deadLetteredBasis: SyncLaneDeadLetteredBasis;
  remainderBasis: SyncLaneRemainderBasis;
  resumeBlocked: boolean;
  oldestPendingSinceIso: string | null;
  oldestPendingBasis: OldestPendingBasis;
  tracksDurableCursor: boolean;
  cursorValue: string | null;
  cursorWrittenAtIso: string | null;
  cursorBoundaryValue?: string | null;
  activity: LaneActivity;
  nowMs: number;
  parkedCount?: number | null;
  withheldCount?: number | null;
};
