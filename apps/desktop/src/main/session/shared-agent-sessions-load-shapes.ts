import type { SyncedSessionLoadOptions } from "../agent-sync/agent-session-sync-source.js";

export const LIST_LOAD: SyncedSessionLoadOptions = {
  readOnly: true,
  omitEventData: true,
  omitTokenEventCostColumns: true,
  omitPreviewStrippedMetadata: true,
};
