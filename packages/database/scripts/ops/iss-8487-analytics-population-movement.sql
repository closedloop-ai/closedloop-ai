
\set ON_ERROR_STOP on
\timing off

\set cutover '2026-08-19'

CREATE TEMP VIEW iss8487_base AS
SELECT
  s.artifact_id,
  s.session_started_at,
  s.state              AS session_state,
  a.status             AS artifact_status,
  s.ends_with_error,

  GREATEST(
    EXTRACT(EPOCH FROM (
      COALESCE(s.session_ended_at, s.last_activity_at) - s.session_started_at
    )),
    0
  ) / 60 AS wall_clock_minutes,

  (
    CASE
      WHEN jsonb_typeof(s.pull_requests) = 'array'
      THEN jsonb_array_length(s.pull_requests) > 0
      ELSE false
    END
    OR COALESCE(s.files_changed, 0) > 0
  ) AS produced_artifact,

  COALESCE(tu.usd, 0)::numeric AS usd,

  CASE
    WHEN s.state IS NOT NULL AND s.state NOT IN ('COMPLETED', 'ERROR')
      THEN 'unknown'
    WHEN s.ends_with_error IS TRUE  THEN 'errored'
    WHEN s.ends_with_error IS FALSE THEN 'clean'
    ELSE 'unknown'
  END AS outcome_before,

  CASE
    WHEN a.status IS NOT NULL AND a.status NOT IN ('inactive', 'error')
      THEN 'unknown'
    WHEN s.ends_with_error IS TRUE  THEN 'errored'
    WHEN s.ends_with_error IS FALSE THEN 'clean'
    ELSE 'unknown'
  END AS outcome_after
FROM session_detail s
JOIN artifacts a ON a.id = s.artifact_id
LEFT JOIN (
  SELECT agent_session_id, SUM(estimated_cost) AS usd
  FROM agent_session_token_usage
  GROUP BY agent_session_id
) tu ON tu.agent_session_id = s.artifact_id;

CREATE TEMP VIEW iss8487_classified AS
SELECT
  b.*,
  (b.outcome_before = 'clean'   AND b.outcome_after = 'unknown') AS moved_clean_to_unknown,
  (b.outcome_before = 'errored' AND b.outcome_after = 'unknown') AS moved_errored_to_unknown,
  (
    b.outcome_before = 'clean'
    AND b.outcome_after = 'unknown'
    AND NOT b.produced_artifact
    AND b.wall_clock_minutes > 0
  ) AS newly_lost
FROM iss8487_base b;

CREATE TEMP VIEW iss8487_windows AS
SELECT * FROM (VALUES
  ('1_pre_30d',  (:'cutover'::timestamp - interval '30 days'), :'cutover'::timestamp),
  ('2_post_30d', :'cutover'::timestamp, (:'cutover'::timestamp + interval '30 days')),
  ('3_all',      '-infinity'::timestamp, 'infinity'::timestamp)
) AS w(window_label, since, until);

CREATE TEMP VIEW iss8487_windowed AS
SELECT w.window_label, w.since, w.until, c.*
FROM iss8487_windows w
JOIN iss8487_classified c
  ON c.session_started_at >= w.since AND c.session_started_at < w.until;

\echo ''
\echo '=== 0. WINDOW BOUNDS ==================================================='
\echo '    Print the bounds and the ELAPSED length with the numbers, so every'
\echo '    count below carries its own window and no rate is read off a'
\echo '    nominal 30 days that has not finished.'
SELECT
  window_label,
  since,
  until,
  (now() AT TIME ZONE 'UTC') AS measured_at_utc,
  CASE
    WHEN since = '-infinity'::timestamp THEN NULL
    ELSE round(
      EXTRACT(EPOCH FROM (
        LEAST(until, now() AT TIME ZONE 'UTC') - since
      )) / 86400.0, 2
    )
  END AS elapsed_days
FROM iss8487_windows
ORDER BY window_label;

\echo ''
\echo '=== 1. THE MOVED COHORT, by window ====================================='
\echo '    denominator = sessions whose session_started_at falls in the window'
\echo '    (every session_detail row joined to its artifact — the same'
\echo '    population both screens read).'
\echo '    moved_clean_to_unknown is AC1: graded Clean before ISS-7019,'
\echo '    Unknown after. minutes/usd size it in the two screens own units.'
SELECT
  window_label,
  count(*)                                                    AS denominator_sessions,
  count(*) FILTER (WHERE moved_clean_to_unknown)              AS moved_clean_to_unknown,
  round(
    100.0 * count(*) FILTER (WHERE moved_clean_to_unknown) / nullif(count(*), 0),
    4
  )                                                           AS moved_pct_of_sessions,
  round(
    SUM(wall_clock_minutes) FILTER (WHERE moved_clean_to_unknown)::numeric,
    1
  )                                                           AS moved_wall_clock_minutes,
  round(SUM(usd) FILTER (WHERE moved_clean_to_unknown), 2)    AS moved_usd,
  count(*) FILTER (WHERE moved_errored_to_unknown)            AS moved_errored_to_unknown,
  round(SUM(usd) FILTER (WHERE moved_errored_to_unknown), 2)  AS moved_errored_usd
FROM iss8487_windowed
GROUP BY window_label
ORDER BY window_label;

\echo ''
\echo '=== 2. THE FULL BEFORE -> AFTER PARTITION =============================='
\echo '    Every session, both grades. Section 1s numerator is checkable'
\echo '    against this, and it shows which other buckets moved.'
SELECT
  window_label,
  outcome_before,
  outcome_after,
  count(*)                                   AS sessions,
  round(SUM(wall_clock_minutes)::numeric, 1) AS wall_clock_minutes,
  round(SUM(usd), 2)                         AS usd
FROM iss8487_windowed
GROUP BY window_label, outcome_before, outcome_after
ORDER BY window_label, sessions DESC;

\echo ''
\echo '=== 3. LOST-WORK IMPACT of the move ===================================='
\echo '    A moved session that produced nothing and burned wall-clock was NOT'
\echo '    lost work before (isLostSession excludes Clean) and IS now, filed'
\echo '    under Unattributed. This is the larger of the two effects.'
SELECT
  window_label,
  count(*) FILTER (WHERE moved_clean_to_unknown)              AS moved_sessions,
  count(*) FILTER (WHERE newly_lost)                          AS newly_lost_sessions,
  round(
    SUM(wall_clock_minutes) FILTER (WHERE newly_lost)::numeric,
    1
  )                                                           AS newly_lost_minutes,
  round(SUM(usd) FILTER (WHERE newly_lost), 2)                AS newly_lost_usd
FROM iss8487_windowed
GROUP BY window_label
ORDER BY window_label;

\echo ''
\echo '=== 4. WHICH STATUS the moved sessions carry ==========================='
\echo '    The gate fires on any status that is not literally inactive/error,'
\echo '    so expect active. Anything ELSE here is not a problem with the AFTER'
\echo '    fold: normalizeSessionStatus fail-opens every unrecognized value to'
\echo '    active, so the code grades such a row Unknown exactly as this NOT IN'
\echo '    does. It means a WRITER put something outside the three lifecycle'
\echo '    values into artifacts.status — that is the thing to chase.'
SELECT
  window_label,
  artifact_status,
  count(*) AS sessions
FROM iss8487_windowed
WHERE moved_clean_to_unknown
GROUP BY window_label, artifact_status
ORDER BY window_label, sessions DESC;

\echo ''
\echo '=== 5. INTEGRITY: did the OLD gate ever fire? =========================='
\echo '    The headline rests on session_detail.state being null everywhere, so'
\echo '    the pre-ISS-7019 gate fell through for every row. Expect'
\echo '    state_not_null = 0. A non-zero count does not invalidate the BEFORE'
\echo '    column (it carries the state term) but it does narrow that claim.'
SELECT
  window_label,
  count(*)                                        AS sessions,
  count(*) FILTER (WHERE session_state IS NOT NULL) AS state_not_null,
  count(*) FILTER (WHERE artifact_status IS NULL)   AS artifact_status_null,
  count(*) FILTER (WHERE ends_with_error IS NULL)   AS ends_with_error_null
FROM iss8487_windowed
GROUP BY window_label
ORDER BY window_label;
