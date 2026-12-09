import type {
  AgentSessionSyncSource,
  PersistedSyncState,
} from "./agent-session-sync-source.js";

export type ComponentCursorPersist = (
  sourceKey: string,
  state: PersistedSyncState
) => void | Promise<void>;

export function buildComponentCursorPersist(
  source: AgentSessionSyncSource | null
): ComponentCursorPersist | undefined {
  if (!source?.advanceSyncState) {
    return undefined;
  }
  return (key: string, state: PersistedSyncState) =>
    source.advanceSyncState?.(key, state);
}
