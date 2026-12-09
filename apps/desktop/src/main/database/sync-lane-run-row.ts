import type { PersistedSyncState } from "../agent-sync/agent-session-sync-source.js";
import type { PersistedLaneRun } from "../agent-sync/sync-cursor-state-source.js";

export const SYNC_STATE_LANE_RUN_SELECT = {
  laneStalledSince: true,
  laneGaveUpAt: true,
  laneGaveUpReason: true,
  laneGaveUpSource: true,
} as const satisfies Record<keyof PersistedLaneRun, true>;

export type LoadedLaneRunFields = Pick<
  PersistedSyncState,
  keyof PersistedLaneRun
>;

export function laneRunFieldsFromRow(
  row: PersistedLaneRun | null
): LoadedLaneRunFields {
  if (!row) {
    return {};
  }
  return {
    ...(row.laneStalledSince === null
      ? {}
      : { laneStalledSince: row.laneStalledSince }),
    ...(row.laneGaveUpAt ? { laneGaveUpAt: row.laneGaveUpAt } : {}),
    ...(row.laneGaveUpReason === null
      ? {}
      : { laneGaveUpReason: row.laneGaveUpReason }),
    ...(row.laneGaveUpSource === null
      ? {}
      : { laneGaveUpSource: row.laneGaveUpSource }),
  };
}

export function hasLaneRunRecord(fields: LoadedLaneRunFields): boolean {
  return Object.keys(fields).length > 0;
}
