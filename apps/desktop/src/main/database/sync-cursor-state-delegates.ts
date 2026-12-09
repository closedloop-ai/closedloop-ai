import type {
  PersistedSyncState,
  SyncContractCapabilities,
} from "../agent-sync/agent-session-sync-source.js";
import type { PersistedLaneRun } from "../agent-sync/sync-cursor-state-source.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  sqliteAdvanceSyncState,
  sqliteLoadSyncState,
  syncStateContractStamps,
} from "./sync-cursor-state.js";
import {
  sqliteRecordLaneGiveUp,
  sqliteRecordLaneRun,
} from "./sync-lane-run-state.js";

export function createSyncCursorStateDelegates(prisma: DesktopPrisma) {
  return {
    loadSyncState(
      sourceKey: string,
      contract?: SyncContractCapabilities
    ): Promise<PersistedSyncState | null> {
      return sqliteLoadSyncState(prisma, sourceKey, contract);
    },
    advanceSyncState(
      sourceKey: string,
      state: PersistedSyncState,
      contract?: SyncContractCapabilities
    ): Promise<void> {
      return sqliteAdvanceSyncState(prisma, sourceKey, state, contract);
    },
    recordLaneGiveUp(
      sourceKey: string,
      gaveUpAt: string | null,
      contract?: SyncContractCapabilities
    ): Promise<void> {
      return sqliteRecordLaneGiveUp(
        prisma,
        sourceKey,
        gaveUpAt,
        syncStateContractStamps(contract)
      );
    },
    recordLaneRun(
      sourceKey: string,
      run: PersistedLaneRun,
      contract?: SyncContractCapabilities
    ): Promise<void> {
      return sqliteRecordLaneRun(
        prisma,
        sourceKey,
        run,
        syncStateContractStamps(contract)
      );
    },
  };
}
