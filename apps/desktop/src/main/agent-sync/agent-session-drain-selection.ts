import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  BACKFILL_SESSION_BATCH_SIZE,
  INCREMENTAL_SESSION_BATCH_SIZE,
  INCREMENTAL_SESSION_READY_THRESHOLD,
  MAX_CONSECUTIVE_INCREMENTAL_PASSES,
} from "./agent-session-sync-limits.js";
import { capBatchForBisection } from "./agent-session-sync-validation-failure.js";

const MIN_INCREMENTAL_SYNC_INTERVAL_MS = 30_000;

export type DrainSelectionInput = {
  nowMs: number;
  incrementalQueue: readonly string[];
  backfillQueue: readonly string[];
  lastIncrementalBatchAttemptedAtMs: number;
  consecutiveIncrementalPasses: number;
  pickReady: (
    queue: readonly string[],
    limit: number,
    nowMs: number
  ) => string[];
  validationBisectIds: ReadonlySet<string>;
};

export type DrainSelection = {
  syncMode: AgentSessionSyncMode | null;
  candidateIds: string[];
  incrementalAttemptedAtMs: number | null;
};

export function selectDrainCandidates(
  input: DrainSelectionInput
): DrainSelection {
  const reserveForBackfill = shouldReserveTickForBackfill(input);
  if (!reserveForBackfill) {
    const incremental = pickIncrementalBatch(input);
    if (incremental.length > 0) {
      return incrementalSelection(incremental, input.nowMs);
    }
  }
  if (input.backfillQueue.length > 0) {
    const backfill = capBatchForBisection(
      input.pickReady(
        input.backfillQueue,
        BACKFILL_SESSION_BATCH_SIZE,
        input.nowMs
      ),
      input.validationBisectIds
    );
    if (backfill.length > 0) {
      return {
        syncMode: AgentSessionSyncMode.Backfill,
        candidateIds: backfill,
        incrementalAttemptedAtMs: null,
      };
    }
  }
  if (reserveForBackfill) {
    const incremental = pickIncrementalBatch(input);
    if (incremental.length > 0) {
      return incrementalSelection(incremental, input.nowMs);
    }
  }
  return {
    syncMode: null,
    candidateIds: [],
    incrementalAttemptedAtMs: null,
  };
}

export function advanceIncrementalPassCount(
  current: number,
  selected: AgentSessionSyncMode | null
): number {
  if (selected === null) {
    return current;
  }
  return selected === AgentSessionSyncMode.Incremental ? current + 1 : 0;
}

function shouldReserveTickForBackfill(input: DrainSelectionInput): boolean {
  return (
    input.backfillQueue.length > 0 &&
    input.consecutiveIncrementalPasses >= MAX_CONSECUTIVE_INCREMENTAL_PASSES
  );
}

function pickIncrementalBatch(input: DrainSelectionInput): string[] {
  if (input.incrementalQueue.length === 0) {
    return [];
  }
  const gateOpen =
    input.incrementalQueue.length >= INCREMENTAL_SESSION_READY_THRESHOLD ||
    input.nowMs - input.lastIncrementalBatchAttemptedAtMs >=
      MIN_INCREMENTAL_SYNC_INTERVAL_MS;
  if (!gateOpen) {
    return [];
  }
  return capBatchForBisection(
    input.pickReady(
      input.incrementalQueue,
      INCREMENTAL_SESSION_BATCH_SIZE,
      input.nowMs
    ),
    input.validationBisectIds
  );
}

function incrementalSelection(
  candidateIds: string[],
  nowMs: number
): DrainSelection {
  return {
    syncMode: AgentSessionSyncMode.Incremental,
    candidateIds,
    incrementalAttemptedAtMs: nowMs,
  };
}
