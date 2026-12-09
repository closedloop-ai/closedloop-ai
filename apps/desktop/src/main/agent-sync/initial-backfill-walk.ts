import type {
  SessionCursorRow,
  SessionWalkCursorRow,
} from "./agent-session-read-model.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";

export type InitialBackfillWalkDeps = {
  source: AgentSessionSyncSource;
  isCurrentSourceState: () => boolean;
  isCurrentSourceIdentity: () => boolean;
  historicalBackfillEnabled: boolean;
  readObservedTopUpdatedAt: () => string | null;
  markInitialPassRun: () => void;
  seedObservedTop: (rows: readonly SessionCursorRow[]) => number;
  enqueueBackfillRows: (rows: readonly SessionWalkCursorRow[]) => string[];
  resetDeadLetterRevisit: () => void;
  resolveSourceKey: () => string | null;
  seedThenPersistInitialBackfill: (
    sourceKey: string,
    ids: string[],
    isCurrentIdentity: () => boolean
  ) => Promise<void>;
  logInfo: (message: string) => void;
};

export async function runInitialBackfillWalk(
  deps: InitialBackfillWalkDeps
): Promise<void> {
  if (deps.readObservedTopUpdatedAt() !== null) {
    deps.markInitialPassRun();
    return;
  }

  const rows = await listInitialCursorRows(deps);
  if (!deps.isCurrentSourceState()) {
    return;
  }
  deps.markInitialPassRun();
  if (rows.length === 0) {
    return;
  }

  const topIdCount = deps.seedObservedTop(rows);
  if (!deps.historicalBackfillEnabled) {
    deps.logInfo(
      `deferred historical backfill; initialized incremental cursor at ${rows[0].updated_at} with ${topIdCount} top session(s)`
    );
    return;
  }

  const newlyQueued = deps.enqueueBackfillRows(rows);
  deps.resetDeadLetterRevisit();
  deps.logInfo(`queued historical backfill for ${rows.length} agent sessions`);

  const sourceKey = deps.resolveSourceKey();
  if (sourceKey) {
    await deps.seedThenPersistInitialBackfill(
      sourceKey,
      newlyQueued,
      deps.isCurrentSourceIdentity
    );
  }
}

function listInitialCursorRows(
  deps: InitialBackfillWalkDeps
): SessionWalkCursorRow[] | Promise<SessionWalkCursorRow[]> {
  const { source } = deps;
  if (deps.historicalBackfillEnabled || !source.listTopSessionCursorRows) {
    return source.listAllSessionCursorRows();
  }
  return source.listTopSessionCursorRows();
}
