import type { SyncLaneRemainderBasis } from "../../shared/sync-burndown-contract.js";

export type OutboxBurndownCounts = {
  remainderBasis: SyncLaneRemainderBasis;
  pending: number;
  readyPending: number;
  deadLettered: number;
  withheld: number;
  oldestPendingSinceIso: string | null;
  unmeasuredRows: number;
};
