import { z } from "zod";
import type {
  PersistedSyncState,
  SyncContractCapabilities,
} from "./agent-session-sync-source.js";

export type PersistedLaneRun = {
  laneStalledSince: string | null;
  laneGaveUpAt: string | null;
  laneGaveUpReason: string | null;
  laneGaveUpSource: string | null;
};

export type SyncCursorStateSource = {
  loadSyncState?(
    sourceKey: string,
    contract?: SyncContractCapabilities
  ): PersistedSyncState | null | Promise<PersistedSyncState | null>;
  advanceSyncState?(
    sourceKey: string,
    state: PersistedSyncState,
    contract?: SyncContractCapabilities
  ): void | Promise<void>;
  recordLaneGiveUp?(
    sourceKey: string,
    gaveUpAt: string | null,
    contract?: SyncContractCapabilities
  ): void | Promise<void>;
  recordLaneRun?(
    sourceKey: string,
    run: PersistedLaneRun,
    contract?: SyncContractCapabilities
  ): void | Promise<void>;
};

export function emptySyncStateCursor() {
  return {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    deadLetteredIds: [],
  } satisfies PersistedSyncState;
}

export const LANE_RUN_COLUMN_SCHEMAS = {
  laneStalledSince: z.iso.datetime(),
  laneGaveUpAt: z.iso.datetime(),
  laneGaveUpReason: z.string().min(1),
  laneGaveUpSource: z.string().min(1),
} satisfies Record<keyof PersistedLaneRun, z.ZodTypeAny>;
