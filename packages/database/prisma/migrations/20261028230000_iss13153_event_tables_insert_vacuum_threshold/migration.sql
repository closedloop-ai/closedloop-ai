-- ISS-13153: vacuum the two insights event tables after a fixed number of
-- inserts, so the visibility map keeps up with them.
--
-- The /insights/utilization event reads (countEvents, fetchEventTypeBuckets,
-- fetchEventVolume) and the activity heatmap scan their tables index-only, but
-- every row on a page vacuum has not yet marked all-visible costs a heap fetch.
-- Under the default insert trigger (1000 + 0.2 x reltuples) production vacuumed
-- agent_session_token_events after about 1.876M inserts: 1,779,301 inserts
-- piled up between 2026-10-21T15:23Z and 2026-10-27T22:10Z, and the 90-day
-- heatmap read took 2,033,083 heap fetches (95.0 s). agent_session_events
-- would wait for about 1.12M inserts.
--
-- 261,100 is the heap-fetch count of the 90-day countEvents read that
-- production measured at 2.1 s (ISS-12776, 2026-10-20, largest org). A
-- threshold of that many inserts makes autovacuum eligible to start once that
-- many rows have been inserted since the last vacuum. It is a trigger, not a
-- cap: naptime, worker availability and cost throttling sit between it and the
-- visibility map catching up. Scale factor 0 so the trigger does not grow with
-- the table.
-- Storage parameters only: no data change, no result change, and Prisma's
-- schema does not model them, so there is no drift. Changing autovacuum
-- parameters takes SHARE UPDATE EXCLUSIVE (PostgreSQL ALTER TABLE docs), which
-- reads and writes do not wait on.

ALTER TABLE "agent_session_events" SET (autovacuum_vacuum_insert_threshold = 261100, autovacuum_vacuum_insert_scale_factor = 0);

ALTER TABLE "agent_session_token_events" SET (autovacuum_vacuum_insert_threshold = 261100, autovacuum_vacuum_insert_scale_factor = 0);
