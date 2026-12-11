import { z } from "zod";

export const DbHostRejectedReplyOp = {
  FindExistingSessionIds: "sync_source.find_existing_session_ids",
  LoadSyncState: "sync_source.load_sync_state",
  LoadPendingSessionOutboxEngineState:
    "sync_source.load_pending_outbox_retry_state",
  LoadPendingOutboxRetryState: "sync_source.load_pending_outbox_retry_state",
  LoadPendingOutboxIds: "sync_source.load_pending_outbox_ids",
  ReEnqueueRecoveredDeadLetter: "sync_source.re_enqueue_recovered_dead_letter",
  FindLocallyOversizedSessions: "sync_source.find_locally_oversized_sessions",
} as const;

export type DbHostRejectedReplyOp =
  (typeof DbHostRejectedReplyOp)[keyof typeof DbHostRejectedReplyOp];

export const dbHostReplyRejectedDiagnosticsSchema = z
  .object({ op: z.enum(Object.values(DbHostRejectedReplyOp)) })
  .strip()
  .optional();
