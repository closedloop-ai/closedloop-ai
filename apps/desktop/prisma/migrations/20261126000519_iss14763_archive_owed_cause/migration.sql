-- ISS-14763: a durable record of why a transcript's cloud archive is behind its
-- local file, the compute target the lane recorded that cause under, and the
-- one-shot upgrade re-arm flag for rows an earlier build left frozen. See
-- `TranscriptSyncState.archiveOwedCause` / `archiveOwedCauseComputeTargetId` /
-- `archiveRearmOwed`.
ALTER TABLE transcript_sync_state ADD COLUMN archive_owed_cause TEXT;
ALTER TABLE transcript_sync_state ADD COLUMN archive_owed_cause_compute_target_id TEXT;
ALTER TABLE transcript_sync_state ADD COLUMN archive_rearm_owed BOOLEAN NOT NULL DEFAULT false;
