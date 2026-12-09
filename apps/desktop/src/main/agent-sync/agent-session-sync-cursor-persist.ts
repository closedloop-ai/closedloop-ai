import type { AgentSessionSyncClass } from "./agent-session-sync-contract.js";
import {
  type CursorPrefixBoundary,
  resolveCursorPrefixBoundary,
  resolveOldestOwedUpdatedAt,
  type SessionCursorBoundary,
} from "./agent-session-sync-cursor-prefix.js";
import { buildPersistedCursorState } from "./agent-session-sync-service-helpers.js";
import type {
  AgentSessionOutboxEntry,
  AgentSessionSyncSource,
  PersistedSyncState,
  SyncContractCapabilities,
} from "./agent-session-sync-source.js";

export type SessionCursorPersistState = {
  historicalBackfillEnabled: boolean;
  sourceKey: string | null;
  source: AgentSessionSyncSource | null;
  contract?: SyncContractCapabilities;
  unackedIds: readonly string[];
  queuedUpdatedAtById: ReadonlyMap<string, string>;
  observedTopUpdatedAt: string | null;
  observedIdsAtTopUpdatedAt: ReadonlySet<string>;
  deadLetteredIds: Iterable<string>;
};

export type SessionCursorPersister = {
  persistIfAdvanced(): void;
  seedThenPersistInitialBackfill(
    sourceKey: string,
    ids: string[],
    isCurrentIdentity?: () => boolean
  ): Promise<void>;
  readBoundary(): SessionCursorBoundary | null;
  noteResumedFrom(observedTopUpdatedAt: string): void;
  reset(): void;
};

export function createSessionCursorPersister(
  readState: () => SessionCursorPersistState,
  warn: (message: string) => void,
  backfillSyncClass: AgentSessionSyncClass
): SessionCursorPersister {
  let lastPersistedTopUpdatedAt: string | null = null;
  let identityGeneration = 0;
  return {
    persistIfAdvanced() {
      const state = readState();
      const { source, sourceKey } = state;
      if (!(canWriteCursor(state) && sourceKey && source?.advanceSyncState)) {
        return;
      }
      const boundary = resolveCursorPrefixBoundary({
        unackedIds: state.unackedIds,
        queuedUpdatedAtById: state.queuedUpdatedAtById,
        observedTopUpdatedAt: state.observedTopUpdatedAt,
        observedIdsAtTopUpdatedAt: state.observedIdsAtTopUpdatedAt,
        lastPersistedTopUpdatedAt,
      });
      if (boundary === null) {
        return;
      }
      const rollbackTo = lastPersistedTopUpdatedAt;
      const generation = identityGeneration;
      lastPersistedTopUpdatedAt = boundary.observedTopUpdatedAt;
      const rollback = (error: unknown) => {
        if (
          generation === identityGeneration &&
          lastPersistedTopUpdatedAt === boundary.observedTopUpdatedAt
        ) {
          lastPersistedTopUpdatedAt = rollbackTo;
        }
        warn(`failed to persist agent-session sync cursor: ${reason(error)}`);
      };
      try {
        Promise.resolve(
          source.advanceSyncState(
            sourceKey,
            snapshot(state.deadLetteredIds, boundary, warn),
            state.contract
          )
        ).catch(rollback);
      } catch (error) {
        rollback(error);
      }
    },
    async seedThenPersistInitialBackfill(sourceKey, ids, isCurrentIdentity) {
      const generation = identityGeneration;
      if (
        !(await seedOutbox(
          readState(),
          sourceKey,
          ids,
          backfillSyncClass,
          warn
        ))
      ) {
        return;
      }
      if (generation !== identityGeneration) {
        return;
      }
      if (isCurrentIdentity && !isCurrentIdentity()) {
        return;
      }
      const state = readState();
      const { source } = state;
      const observedTopUpdatedAt = state.observedTopUpdatedAt;
      if (!(source?.advanceSyncState && observedTopUpdatedAt)) {
        return;
      }
      try {
        await source.advanceSyncState(
          sourceKey,
          snapshot(
            state.deadLetteredIds,
            {
              observedTopUpdatedAt,
              observedIdsAtTopUpdatedAt: state.observedIdsAtTopUpdatedAt,
            },
            warn
          ),
          state.contract
        );
        if (generation === identityGeneration) {
          lastPersistedTopUpdatedAt = observedTopUpdatedAt;
        }
      } catch (error) {
        warn(`failed to persist initial backfill cursor: ${reason(error)}`);
      }
    },
    readBoundary() {
      const state = readState();
      if (!(canWriteCursor(state) && state.sourceKey)) {
        return null;
      }
      const value = resolveOldestOwedUpdatedAt(state);
      return value === null ? null : { sourceKey: state.sourceKey, value };
    },
    noteResumedFrom(observedTopUpdatedAt) {
      lastPersistedTopUpdatedAt = observedTopUpdatedAt;
    },
    reset() {
      lastPersistedTopUpdatedAt = null;
      identityGeneration += 1;
    },
  };
}

async function seedOutbox(
  state: SessionCursorPersistState,
  sourceKey: string,
  ids: readonly string[],
  syncClass: AgentSessionSyncClass,
  warn: (message: string) => void
): Promise<boolean> {
  const { source } = state;
  if (ids.length === 0 || !source?.enqueueOutboxEntries) {
    return false;
  }
  const entries: AgentSessionOutboxEntry[] = ids.map((externalSessionId) => ({
    externalSessionId,
    syncClass,
  }));
  try {
    await source.enqueueOutboxEntries(sourceKey, entries);
    return true;
  } catch (error) {
    warn(
      `failed to record ${entries.length} outbox enqueue(s): ${reason(error)}`
    );
    return false;
  }
}

function snapshot(
  deadLetteredIds: Iterable<string>,
  boundary: CursorPrefixBoundary,
  warn: (message: string) => void
): PersistedSyncState {
  return buildPersistedCursorState(
    {
      observedTopUpdatedAt: boundary.observedTopUpdatedAt,
      observedIdsAtTopUpdatedAt: boundary.observedIdsAtTopUpdatedAt,
      deadLetteredIds,
    },
    warn
  );
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function canWriteCursor(state: SessionCursorPersistState): boolean {
  return (
    state.historicalBackfillEnabled &&
    Boolean(state.sourceKey) &&
    Boolean(state.source?.advanceSyncState)
  );
}
