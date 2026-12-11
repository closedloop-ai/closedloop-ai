"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { getSessionSyncStatus } from "@repo/app/agents/lib/session-sync-status";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../../lib/session-transcript-href";
export function useSessionSyncValueLabel(
  session: AgentSessionDetail,
  transcriptNeverExpected?: boolean
): string | null {
  const correctsFalseSyncingVerdict =
    transcriptNeverExpected === true && isMainTranscriptAbsent(session);
  const syncStatus = getSessionSyncStatus(
    correctsFalseSyncingVerdict
      ? {
          lastSyncedAt: session.lastSyncedAt,
          transcriptDisposition: TranscriptDisposition.NeverExpected,
          cloudSyncState: session.cloudSyncState,
        }
      : session
  );
  return syncStatus.valueLabel ?? null;
}

function isMainTranscriptAbsent(session: AgentSessionDetail): boolean {
  const main = session.transcripts?.find(
    (summary) => summary.fileKey === MAIN_TRANSCRIPT_FILE_KEY
  );
  return (
    main === undefined || main.availability === TranscriptAvailability.Missing
  );
}
