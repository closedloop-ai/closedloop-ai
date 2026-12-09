-- ISS-14763: mark, once, the transcript rows an earlier build left stuck behind
-- their cloud archive, so the discovery sweep re-queues each one a single time
-- under the compute target it belongs to (`requeueOwedArchiveRearms`). Running
-- in a migration is what makes it one-shot: the runner applies it once per
-- store, and the sweep clears the flag in the same write that re-queues.
--
-- 1. Dead-lettered for one JSONL line over the redaction ceiling. The executor
--    wrote this exact reason prefix (`handleRedactedLineTooLong`).
UPDATE transcript_sync_state
   SET archive_rearm_owed = true,
       archive_owed_cause = 'line_over_cap'
 WHERE status = 'dead'
   AND last_error LIKE 'skipped: redacted transcript line exceeds maximum byte length%';

-- 2. Settled idle on the cloud's "a verified archive exists" answer while this
--    row's own verified cursor was past zero: the archive held a prefix and
--    the lane stopped short of the rest. Excluded: offset 0 (clause 3) and
--    files over the 2 GiB whole-file cap, which stay under that cap's own rule.
--    The cause is recorded under the target whose cloud gave that answer, so it
--    speaks only for that target's archive. Clause 1 records none: a line over
--    the ceiling is a fact about the file under every target.
UPDATE transcript_sync_state
   SET archive_rearm_owed = true,
       archive_owed_cause = 'behind_verified_archive',
       archive_owed_cause_compute_target_id = cloud_uploaded_compute_target_id
 WHERE status = 'idle'
   AND cloud_uploaded_at IS NOT NULL
   AND synced_byte_offset > 0
   AND (last_size IS NULL OR last_size <= 2147483648);

-- 3. The same answer at offset 0: nothing verified in the cloud, so either a
--    line over the ceiling in the first window or an ISS-4815 missing source.
--    SQL cannot tell them apart; the source file can. Flagged only: the sweep
--    re-queues a row whose source file exists and is non-empty and clears the
--    flag on the rest, which stay as they are.
UPDATE transcript_sync_state
   SET archive_rearm_owed = true
 WHERE status = 'idle'
   AND cloud_uploaded_at IS NOT NULL
   AND synced_byte_offset = 0
   AND (last_size IS NULL OR last_size <= 2147483648);
