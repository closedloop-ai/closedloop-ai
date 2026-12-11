import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import {
  normalizeDisplayedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SessionSyncPresentation } from "@repo/app/agents/lib/session-sync-presentation";
import {
  agentSessionToSessionTableRow,
  resolveSessionRepoLabel,
  type SessionRowResolutionOptions,
} from "@repo/app/agents/lib/session-table-row";
import { SESSIONS_STATUS_COLUMN_ID } from "./sessions-table-columns";

export function isSessionRowUploading(item: AgentSessionListItem): boolean {
  return item.transcriptDisposition === TranscriptDisposition.Syncing;
}

export function isSessionSyncStateFolded(
  item: AgentSessionListItem,
  foldActive: boolean,
  displayedStatus: string = item.status
): boolean {
  return (
    resolveSessionSyncPresentation(item, foldActive, displayedStatus) ===
    SessionSyncPresentation.Syncing
  );
}

export function isSyncStateFoldActive(visibleColumns?: Set<string>): boolean {
  return (
    visibleColumns === undefined ||
    visibleColumns.has(SESSIONS_STATUS_COLUMN_ID)
  );
}

export function toSessionTableRowWithSyncFold(
  item: AgentSessionListItem,
  foldActive: boolean,
  options: SessionRowResolutionOptions = {}
): SessionTableRow {
  const row = agentSessionToSessionTableRow(
    item,
    resolveSessionRepoLabel(item),
    options
  );
  const syncPresentation = resolveSessionSyncPresentation(
    item,
    foldActive,
    row.status
  );
  if (syncPresentation) {
    return { ...row, syncPresentation };
  }
  return row;
}

export function resolveSessionSyncPresentation(
  item: AgentSessionListItem,
  foldActive: boolean,
  displayedStatus: string = item.status
): SessionSyncPresentation | undefined {
  if (!foldActive) {
    return undefined;
  }
  if (
    normalizeDisplayedSessionStatus(displayedStatus) !== SESSION_STATUS.ACTIVE
  ) {
    return undefined;
  }
  if (isSessionRowUploading(item)) {
    return SessionSyncPresentation.Syncing;
  }
  return undefined;
}
