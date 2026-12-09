import type { SessionUpdateCursorRow } from "./agent-session-read-model.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";
import {
  feedIncrementalCursorRows,
  type IncrementalCursorAdvance,
  type IncrementalQueueFeedState,
} from "./incremental-cursor-feed.js";

export async function runIncrementalUpdatePass(
  deps: IncrementalUpdatePassDeps
): Promise<void> {
  const previousTopUpdatedAt = deps.observedTopUpdatedAt;
  if (!previousTopUpdatedAt) {
    return;
  }

  const previousTopIds = new Set(deps.observedIdsAtTopUpdatedAt);
  const rows = await deps.source.listUpdatedSessionCursorRows(
    previousTopUpdatedAt,
    [...previousTopIds]
  );
  if (!deps.isCurrentSourceState()) {
    return;
  }
  if (rows.length === 0) {
    return;
  }
  deps.noteRowsRead(rows);

  const advance = feedIncrementalCursorRows(
    deps.readQueueState(),
    rows,
    previousTopUpdatedAt,
    previousTopIds
  );
  if (advance.newlyQueued.length > 0) {
    deps.onNewWorkQueued();
  }

  deps.enqueueOutbox(advance.newlyQueued);
  deps.rePendOutbox(advance.newlyQueued);

  deps.adoptWatermark(advance);
}

type IncrementalUpdatePassDeps = {
  observedTopUpdatedAt: string | null;
  observedIdsAtTopUpdatedAt: ReadonlySet<string>;
  source: Pick<AgentSessionSyncSource, "listUpdatedSessionCursorRows">;
  isCurrentSourceState: () => boolean;
  readQueueState: () => IncrementalQueueFeedState;
  onNewWorkQueued: () => void;
  noteRowsRead: (rows: readonly SessionUpdateCursorRow[]) => void;
  enqueueOutbox: (ids: string[]) => void;
  rePendOutbox: (ids: string[]) => void;
  adoptWatermark: (advance: IncrementalCursorAdvance) => void;
};
