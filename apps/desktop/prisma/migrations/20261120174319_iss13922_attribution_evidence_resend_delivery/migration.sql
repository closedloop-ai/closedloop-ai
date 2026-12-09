-- ISS-13922: which sessions the ISS-13483 attribution evidence resend has
-- confirmed delivered, so a later run does not queue them again.
--
-- The resend selects every attribution-revision session with evidence, and
-- queuing does not change that predicate, so a run that ends before its
-- trigger records completion re-queues the whole population next time (518
-- already-delivered sessions on 2026-11-09). One row per session the pass
-- queued, written in the same transaction as its outbox row:
--
-- - `digest`: the `session_operation_claims.digest` the session had when
--   queued. A later run skips the session only while it still has this digest.
-- - `run_id`: the pass run that queued it. Only that run's drain checks touch
--   the row; a re-queue resets the two timestamps below.
-- - `acked_seen_at`: the first drain check of that run that found no outbox
--   row for the session under any key. Only a verified ack removes a session's
--   last outbox row: a re-key, or the delete of a row another key covers,
--   leaves one behind.
-- - `confirmed_at`: set by a later drain check of the same run once the
--   answer has stayed on for the trigger's confirm period past
--   `acked_seen_at`, the rule the trigger already uses for the whole resend.
--
-- `ON DELETE CASCADE` like the other session-keyed resync markers: a purged
-- session has nothing left to resend. Losing the table costs one re-send.
CREATE TABLE IF NOT EXISTS "attribution_evidence_resend_delivery" (
    "session_id" TEXT NOT NULL PRIMARY KEY,
    "digest" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "acked_seen_at" TEXT,
    "confirmed_at" TEXT,
    CONSTRAINT "attribution_evidence_resend_delivery_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
