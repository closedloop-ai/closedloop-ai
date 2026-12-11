import { SyncLane, SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { DesktopSyncBatchOutcome } from "../telemetry/app-otel-runtime.js";
import type { SyncLaneBatchEvent } from "./sync-lane-cloud-health.js";

export type ComputeTargetLinkBlockState = {
  refusedComputeTargetId: string | null;
  refusedBatchCount: number;
  firstRefusedAt: string;
};

export type ComputeTargetLinkBlockTracker = {
  observe(event: SyncLaneBatchEvent, computeTargetId: string | null): void;
  observeLocalOwnershipRefusal(computeTargetId: string): void;
  read(): ComputeTargetLinkBlockState | null;
};

export const ComputeTargetOwnershipRole = {
  Coded: "coded",
  AcceptanceOnly: "acceptance_only",
  Unrelated: "unrelated",
} as const;
export type ComputeTargetOwnershipRole =
  (typeof ComputeTargetOwnershipRole)[keyof typeof ComputeTargetOwnershipRole];

const LANE_OWNERSHIP_ROLE: Record<SyncLane, ComputeTargetOwnershipRole> = {
  [SyncLane.SessionMetadata]: ComputeTargetOwnershipRole.Coded,
  [SyncLane.InvocationParts]: ComputeTargetOwnershipRole.Coded,
  [SyncLane.TranscriptArchive]: ComputeTargetOwnershipRole.Coded,
  [SyncLane.ComponentInventory]: ComputeTargetOwnershipRole.AcceptanceOnly,
  [SyncLane.TraceComments]: ComputeTargetOwnershipRole.Unrelated,
};

export function createComputeTargetLinkBlockTracker(
  now: () => number = Date.now
): ComputeTargetLinkBlockTracker {
  let state: ComputeTargetLinkBlockState | null = null;
  return {
    observe(event, computeTargetId) {
      const role = LANE_OWNERSHIP_ROLE[event.lane];
      if (role === ComputeTargetOwnershipRole.Unrelated) {
        return;
      }
      if (event.reason === SyncReason.TargetNotOwned) {
        if (role === ComputeTargetOwnershipRole.Coded) {
          state = nextBlock(state, computeTargetId, now);
        }
        return;
      }
      if (event.outcome === DesktopSyncBatchOutcome.Success) {
        state = null;
      }
    },
    observeLocalOwnershipRefusal(computeTargetId) {
      if (state?.refusedComputeTargetId === computeTargetId) {
        return;
      }
      state = {
        refusedComputeTargetId: computeTargetId,
        refusedBatchCount: 1,
        firstRefusedAt: new Date(now()).toISOString(),
      };
    },
    read() {
      return state;
    },
  };
}

function nextBlock(
  previous: ComputeTargetLinkBlockState | null,
  computeTargetId: string | null,
  now: () => number
): ComputeTargetLinkBlockState {
  if (
    previous !== null &&
    previous.refusedComputeTargetId === computeTargetId
  ) {
    return {
      ...previous,
      refusedBatchCount: previous.refusedBatchCount + 1,
    };
  }
  return {
    refusedComputeTargetId: computeTargetId,
    refusedBatchCount: 1,
    firstRefusedAt: new Date(now()).toISOString(),
  };
}
