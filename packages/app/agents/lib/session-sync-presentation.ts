import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import type { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";

export const SessionSyncPresentation = {
  Syncing: "syncing",
} as const;
export type SessionSyncPresentation =
  (typeof SessionSyncPresentation)[keyof typeof SessionSyncPresentation];

export const SESSION_STATUS_SYNC_BADGE_TEST_ID =
  "session-status-badge-sync" as const;

export function resolveSessionUploadState(session: {
  cloudSyncState?: AgentSessionCloudSyncState;
  transcriptDisposition?: TranscriptDisposition;
}): SessionUploadState | null {
  const { cloudSyncState } = session;
  if (cloudSyncState === undefined) {
    return null;
  }
  switch (cloudSyncState) {
    case AgentSessionCloudSyncState.Synced:
      return SessionUploadState.Shared;
    case AgentSessionCloudSyncState.Pending:
      return SessionUploadState.Uploading;
    case AgentSessionCloudSyncState.DeadLetter:
      return SessionUploadState.Failed;
    case AgentSessionCloudSyncState.Abandoned:
      return SessionUploadState.Failed;
    default: {
      const unmapped: never = cloudSyncState;
      return unmapped;
    }
  }
}
