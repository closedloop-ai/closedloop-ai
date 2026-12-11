import type { SessionCursorRow } from "./agent-session-read-model.js";

export type IncrementalQueueFeedState = {
  incrementalQueue: string[];
  incrementalQueuedIds: Set<string>;
  backfillQueuedIds: Set<string>;
  queuedUpdatedAtById: Map<string, string>;
};

export type IncrementalCursorAdvance = {
  newlyQueued: string[];
  nextTopUpdatedAt: string;
  nextTopIds: Set<string>;
};

export function feedIncrementalCursorRows(
  state: IncrementalQueueFeedState,
  rows: readonly SessionCursorRow[],
  previousTopUpdatedAt: string,
  previousTopIds: ReadonlySet<string>
): IncrementalCursorAdvance {
  let nextTopUpdatedAt = previousTopUpdatedAt;
  let nextTopIds = new Set(previousTopIds);
  const newlyQueued: string[] = [];

  for (const row of rows) {
    if (row.updated_at > nextTopUpdatedAt) {
      nextTopUpdatedAt = row.updated_at;
      nextTopIds = new Set<string>();
    }
    if (row.updated_at === nextTopUpdatedAt) {
      nextTopIds.add(row.id);
    }
    if (
      !admitsIncrementalRow(state, row, previousTopUpdatedAt, previousTopIds)
    ) {
      continue;
    }
    state.incrementalQueuedIds.add(row.id);
    state.incrementalQueue.push(row.id);
    state.queuedUpdatedAtById.set(row.id, row.updated_at);
    newlyQueued.push(row.id);
  }

  return { newlyQueued, nextTopUpdatedAt, nextTopIds };
}

function admitsIncrementalRow(
  state: IncrementalQueueFeedState,
  row: SessionCursorRow,
  previousTopUpdatedAt: string,
  previousTopIds: ReadonlySet<string>
): boolean {
  if (row.updated_at === previousTopUpdatedAt && previousTopIds.has(row.id)) {
    return false;
  }
  if (state.incrementalQueuedIds.has(row.id)) {
    return false;
  }
  return !state.backfillQueuedIds.has(row.id);
}
