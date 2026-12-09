import type { PersistedSyncState } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  emptySyncStateCursor,
  type PersistedLaneRun,
} from "../src/main/agent-sync/sync-cursor-state-source.js";
import { buildLaneRunSourceKey } from "../src/main/agent-sync/sync-lane-run-key.js";
import {
  hasLaneRunRecord,
  laneRunFieldsFromRow,
} from "../src/main/database/sync-lane-run-row.js";
import { assertWritableLaneRunColumns } from "../src/main/database/sync-lane-run-state.js";

export class FakeSyncStateTable {
  private readonly rows = new Map<string, PersistedSyncState>();
  readonly advanceCalls: Array<{
    sourceKey: string;
    state: PersistedSyncState;
  }> = [];
  readonly laneRunWrites: Array<{
    sourceKey: string;
    run: PersistedLaneRun;
  }> = [];

  seed(sourceKey: string, state: PersistedSyncState): void {
    this.rows.set(sourceKey, {
      ...withoutLaneRun(state),
      ...laneRunFieldsFromRow(laneRunColumnsOf(this.rows.get(sourceKey))),
    });
    if (hasLaneRunRecord(laneRunFieldsFromRow(laneRunColumnsOf(state)))) {
      this.writeLaneRunColumns(sourceKey, laneRunColumnsOf(state));
    }
  }

  load(sourceKey: string): PersistedSyncState | null {
    const cursorRow = this.rows.get(sourceKey);
    const laneRun = laneRunFieldsFromRow(
      laneRunColumnsOf(this.rows.get(buildLaneRunSourceKey(sourceKey)))
    );
    if (!cursorRow) {
      return hasLaneRunRecord(laneRun)
        ? { ...emptySyncStateCursor(), ...laneRun }
        : null;
    }
    return { ...withoutLaneRun(cursorRow), ...laneRun };
  }

  advance(sourceKey: string, state: PersistedSyncState): void {
    this.rows.set(sourceKey, {
      ...withoutLaneRun(state),
      ...laneRunFieldsFromRow(laneRunColumnsOf(this.rows.get(sourceKey))),
    });
    this.advanceCalls.push({ sourceKey, state });
  }

  recordLaneGiveUp(sourceKey: string, gaveUpAt: string | null): void {
    assertWritableLaneRunColumns({ laneGaveUpAt: gaveUpAt });
    this.writeLaneRunColumns(sourceKey, { laneGaveUpAt: gaveUpAt });
  }

  recordLaneRun(sourceKey: string, run: PersistedLaneRun): void {
    assertWritableLaneRunColumns(run);
    this.laneRunWrites.push({ sourceKey, run });
    this.writeLaneRunColumns(sourceKey, run);
  }

  private writeLaneRunColumns(
    sourceKey: string,
    columns: Partial<PersistedLaneRun>
  ): void {
    const key = buildLaneRunSourceKey(sourceKey);
    const row = this.rows.get(key);
    this.rows.set(key, {
      ...withoutLaneRun(row ?? emptySyncStateCursor()),
      ...laneRunFieldsFromRow({ ...laneRunColumnsOf(row), ...columns }),
    });
  }
}

function laneRunColumnsOf(
  row: PersistedSyncState | undefined
): PersistedLaneRun {
  return {
    laneStalledSince: row?.laneStalledSince ?? null,
    laneGaveUpAt: row?.laneGaveUpAt ?? null,
    laneGaveUpReason: row?.laneGaveUpReason ?? null,
    laneGaveUpSource: row?.laneGaveUpSource ?? null,
  };
}

function withoutLaneRun(state: PersistedSyncState): PersistedSyncState {
  const {
    laneStalledSince: _stalledSince,
    laneGaveUpAt: _gaveUpAt,
    laneGaveUpReason: _reason,
    laneGaveUpSource: _source,
    ...cursor
  } = state;
  return cursor;
}
