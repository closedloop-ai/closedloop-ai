-- ISS-14474 re-land of 20261124150000_iss14474_token_event_ndistinct_overrides,
-- which merged in #10151 and never reached production. In the post-merge batch
-- at b365d8b95f its column-list ANALYZE made the destructive-migration lint's
-- lexer and PostgreSQL's parser disagree on whether the file calls a function
-- (the lexer read `"agent_session_token_events" (...)` as a call), which voids
-- the lint's exemptions and fails closed. This re-land keeps both overrides
-- byte-for-byte and analyzes the whole table instead. Re-running it where the
-- original already applied sets the same values again.
--
-- ISS-14474: tell ANALYZE how many distinct values agent_session_token_events
-- holds in the two columns allocation joins on, because the sample it reads
-- cannot find out.
--
-- Production, read-only, 2026-11-18 23:40 UTC. reltuples 6,175,038.
-- - agent_session_id: stored n_distinct 6,948, actual 98,377 (14.2x low). The
--   planner therefore computes 6,175,038 / 6,948 = 889 events for any session,
--   which the 100-entry MCV list trims to 671 outside that list, against a
--   whole-table mean of 62.8 (6,175,038 / 98,377). The 100 listed sessions are
--   unaffected either way, because a listed value is sized from its measured
--   frequency: the largest session in the table, 70,932 events, is estimated
--   at 77,069. So the error this corrects is the OVERestimate on the other
--   98,000-odd, which is most of the fleet and almost every allocation. It is
--   15x measured against those sessions' own mean, not the 62.8: the
--   2026-11-24 reading below estimated 666 where the sessions outside the MCV
--   list average about 43.
-- - source_identity: stored n_distinct 68,014, actual ~5.71M (84x low). The
--   column is 1:1 with its non-null rows, and 6,175,038 x (1 - 0.0751 null) /
--   68,014 = 84.0, the per-identity row count EXPLAIN reports.
--
-- Nothing here is stale and nothing is misconfigured. Autoanalyze ran 2026-11-18
-- 21:12 UTC with n_mod_since_analyze at 51,196, and both columns sit at
-- attstattarget -1, so ANALYZE samples 300 x default_statistics_target 100 =
-- 30,000 of 6,175,038 rows. Distinct-count estimation from 0.5% of a table is
-- biased low for a high-cardinality column -- a documented limit of the
-- estimator, reached by a table that grew past it -- so analyzing more often
-- cannot fix it and these are the overrides Postgres provides for the case.
--
-- Read again 2026-11-24 15:55 UTC: reltuples 6,630,792, up 7.4% in six days,
-- with agent_session_id's n_distinct still pinned at 6,948 and
-- source_identity's at 68,014. The per-identity row count EXPLAIN reports rose
-- with the table, 84 to 90, so that half of the compounding is observed. The
-- per-session estimate did not rise: it read 671, then 666. For
-- agent_session_id the growth below is therefore a projection, not a reading.
--
-- A NEGATIVE value is a RATIO of reltuples, which is the half that matters:
-- 6,948 is a fixed count, so every doubling of this table doubles the planner's
-- belief about how many events a session holds (1,778 at 12M rows), while a
-- ratio survives growth. Each is derived from the reading above, not chosen:
-- - agent_session_id: 98,377 / 6,175,038 = 0.01593.
-- - source_identity: distinct non-null equals the non-null row count, so the
--   ratio IS the non-null fraction, 1 - 0.0751. It drifts only if the share of
--   rows carrying an identity does, never with table size.
-- Re-derive both if the table's shape changes materially.
--
-- ANALYZE is part of this migration, not a follow-up: an attoption is consumed
-- by ANALYZE when it writes pg_statistic.stadistinct, so a migration that sets
-- the options alone leaves every plan reading the old estimate until autoanalyze
-- next fires. It analyzes the whole table, not only these two columns, for the
-- reason the header gives.
--
-- Statistics only: no data change, no result change, and Prisma does not model
-- attoptions, so there is no drift. ALTER COLUMN SET and ANALYZE both take
-- SHARE UPDATE EXCLUSIVE (PostgreSQL ALTER TABLE docs), which reads and writes
-- do not wait on.

ALTER TABLE "agent_session_token_events"
  ALTER COLUMN "agent_session_id" SET (n_distinct = -0.016);

ALTER TABLE "agent_session_token_events"
  ALTER COLUMN "source_identity" SET (n_distinct = -0.9249);

ANALYZE "agent_session_token_events";
