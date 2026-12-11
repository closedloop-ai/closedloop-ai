import { runAsBackgroundDbReads } from "../../shared/db-host-call-priority.js";
import type { SessionAttributionResolverCache } from "./agent-session-attribution.js";
import { rawJsonByteLength } from "./agent-session-sync-compression.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import {
  SESSION_HYDRATION_BYTE_BUDGET,
  SESSION_HYDRATION_SLICE_SIZE,
} from "./agent-session-sync-limits.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";
import { PriorityUploadProjection } from "./priority-upload-projection.js";

export type HydrationBudgetResult = {
  sessions: SyncedAgentSession[];
  attemptedIds: string[];
  deferredIds: string[];
  hydratedBytes: number;
};

export type HydrationBudgetOptions = {
  byteBudget: number;
  sliceSize: number;
  measure?: (value: unknown) => number;
};

export async function hydrateWithinByteBudget(
  ids: string[],
  loadSlice: (
    sliceIds: string[]
  ) => SyncedAgentSession[] | Promise<SyncedAgentSession[]>,
  options: HydrationBudgetOptions
): Promise<HydrationBudgetResult> {
  const measure = options.measure ?? rawJsonByteLength;
  const sliceSize = Math.max(1, options.sliceSize);
  const sessions: SyncedAgentSession[] = [];
  const attemptedIds: string[] = [];
  let hydratedBytes = 0;
  let index = 0;

  while (index < ids.length) {
    const slice = ids.slice(index, index + sliceSize);
    const loaded = await loadSlice(slice);
    attemptedIds.push(...slice);
    sessions.push(...loaded);
    hydratedBytes += measure(loaded);
    index += slice.length;
    if (hydratedBytes >= options.byteBudget) {
      break;
    }
  }

  return {
    sessions,
    attemptedIds,
    deferredIds: ids.slice(index),
    hydratedBytes,
  };
}

export function hydrateSyncCandidates(
  source: AgentSessionSyncSource,
  ids: string[],
  cache: SessionAttributionResolverCache,
  includeMonitoredSessionActivity = false
): Promise<HydrationBudgetResult> {
  return runAsBackgroundDbReads(() =>
    hydrateWithinByteBudget(
      ids,
      (sliceIds) =>
        source.loadSyncedSessions(sliceIds, cache, {
          omitEventData: true,
          includeComponentUsage: true,
          includeMonitoredSessionActivity,
          omitPreviewStrippedMetadata: true,
          priorityProjection: PriorityUploadProjection.PendingUpload,
        }),
      {
        byteBudget: SESSION_HYDRATION_BYTE_BUDGET,
        sliceSize: SESSION_HYDRATION_SLICE_SIZE,
      }
    )
  );
}
