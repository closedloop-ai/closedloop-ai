export const payloadUnitsCte = `
  units AS (
    SELECT t.ord,
           t.ord AS event_ord,
           t.u->>'sourceKey' AS source_key,
           COALESCE(t.u->>'agentId', '') AS agent_key,
           t.u->>'priceKey' AS price_key,
           t.u->>'category' AS category,
           (t.u->>'tokens')::numeric AS tokens,
           (t.u->>'atMs')::numeric AS at_ms,
           t.u->'requestKeys' AS request_keys
    FROM input,
         jsonb_array_elements(input.doc->'units') WITH ORDINALITY AS t(u, ord)
  )
`;

export const associationCtes = `
  recipient_list AS (
    SELECT r #>> '{}' AS recipient_key
    FROM input, jsonb_array_elements(input.doc->'recipients') AS r
  ),
  phase_class AS (
    SELECT p.key AS phase, p.value #>> '{}' AS operation_class
    FROM input, jsonb_each(input.doc->'phaseClasses') AS p
  ),
  work_item_recipients AS (
    SELECT t.p->>0 AS work_item_ref, t.p->>1 AS recipient_key
    FROM input,
         jsonb_array_elements(input.doc->'workItemRecipients') AS t(p)
  ),
  operations AS (
    SELECT t.o->>'recipientKey' AS recipient_key,
           t.o->>'operationClass' AS operation_class,
           COALESCE(t.o->>'agentId', '') AS agent_key,
           (t.o->>'atMs')::numeric AS at_ms,
           t.o->>'requestKey' AS request_key,
           CASE WHEN jsonb_typeof(t.o->'candidateRequestKeys') = 'array'
                THEN t.o->'candidateRequestKeys' ELSE '[]'::jsonb END AS candidates,
           COALESCE((t.o->>'requestUnresolved')::boolean, false) AS unresolved
    FROM input, jsonb_array_elements(input.doc->'operations') AS t(o)
  ),
  receipted_writes AS (
    SELECT request_key, recipient_key FROM operations
    WHERE request_key IS NOT NULL
    UNION
    SELECT c #>> '{}', o.recipient_key
    FROM operations AS o, jsonb_array_elements(o.candidates) AS c
    WHERE o.request_key IS NULL
  ),
  fallback_operations AS (
    SELECT * FROM operations
    WHERE request_key IS NULL
      AND NOT unresolved
      AND jsonb_array_length(candidates) = 0
  ),
  segments AS (
    SELECT t.ord,
           COALESCE(t.s->>'agentId', '') AS agent_key,
           pc.operation_class,
           (t.s->>'startMs')::numeric AS start_ms,
           (t.s->>'endMs')::numeric AS end_ms,
           t.s->>'workItemRef' AS work_item_ref
    FROM input,
         jsonb_array_elements(input.doc->'segments') WITH ORDINALITY AS t(s, ord)
    LEFT JOIN phase_class AS pc ON pc.phase = t.s->>'phase'
  ),
  segment_flags AS (
    SELECT s.*,
           CASE WHEN s.operation_class IS NOT NULL
                 AND s.operation_class IS DISTINCT FROM LAG(s.operation_class) OVER (
                   PARTITION BY s.agent_key ORDER BY s.start_ms, s.end_ms, s.ord)
                THEN 1 ELSE 0 END AS run_start
    FROM segments AS s
  ),
  segment_runs AS (
    SELECT f.*,
           SUM(f.run_start) OVER (PARTITION BY f.agent_key
                                  ORDER BY f.start_ms, f.end_ms, f.ord
                                  ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
             AS run_id
    FROM segment_flags AS f
  ),
  placed_segments AS (
    SELECT r.*,
           ROW_NUMBER() OVER (PARTITION BY r.agent_key
                              ORDER BY r.start_ms, r.end_ms, r.ord) AS rank
    FROM segment_runs AS r
    WHERE r.operation_class IS NOT NULL
  ),
  runs AS (
    SELECT agent_key, run_id,
           MIN(operation_class) AS operation_class,
           MIN(start_ms) AS run_start,
           MAX(end_ms) AS run_end
    FROM placed_segments
    GROUP BY agent_key, run_id
  ),
  run_operations AS (
    SELECT r.agent_key, r.run_id, o.recipient_key,
           o.at_ms IS NOT NULL AND o.at_ms >= r.run_start AND o.at_ms < r.run_end
             AS in_run
    FROM runs AS r
    JOIN fallback_operations AS o
      ON o.agent_key = r.agent_key AND o.operation_class = r.operation_class
  ),
  run_facts AS (
    SELECT agent_key, run_id,
           CASE WHEN COUNT(DISTINCT recipient_key) FILTER (WHERE in_run) = 1
                THEN MIN(recipient_key) FILTER (WHERE in_run) END AS sole_recipient
    FROM run_operations
    GROUP BY agent_key, run_id
  ),
  run_operated AS (
    SELECT DISTINCT agent_key, run_id, recipient_key FROM run_operations
  ),
  unit_stream AS (
    SELECT agent_key, start_ms AS at, 0 AS kind, rank AS sort_key,
           rank AS segment_rank, NULL::bigint AS unit_ord
    FROM placed_segments
    UNION ALL
    SELECT agent_key, at_ms, 1, ord, NULL, ord FROM units
  ),
  unit_segment AS (
    SELECT unit_ord, agent_key,
           MAX(segment_rank) OVER (PARTITION BY agent_key
                                   ORDER BY at, kind, sort_key
                                   ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
             AS segment_rank
    FROM unit_stream
  ),
  unit_writes AS (
    SELECT u.ord,
           COUNT(DISTINCT w.recipient_key) AS recipients,
           MIN(w.recipient_key) AS sole_recipient
    FROM units AS u
    JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(u.request_keys) = 'array' THEN u.request_keys ELSE '[]'::jsonb END) AS k(request_key) ON TRUE
    JOIN receipted_writes AS w ON w.request_key = k.request_key
    GROUP BY u.ord
  ),
  -- One concatenated equality, because with the agent and rank as separate
  -- equalities the planner can merge on the agent alone and filter the rank,
  -- which compares every segment of an agent with every unit of it.
  unit_fallback AS (
    SELECT u.ord,
           p.run_id,
           p.work_item_ref,
           rf.sole_recipient,
           CASE WHEN ro.recipient_key IS NOT NULL THEN wir.recipient_key END AS by_ref
    FROM units AS u
    JOIN unit_segment AS us ON us.unit_ord = u.ord
    JOIN placed_segments AS p
      ON p.agent_key || ':' || p.rank = us.agent_key || ':' || us.segment_rank
     AND u.at_ms < p.end_ms
    LEFT JOIN run_facts AS rf ON rf.agent_key = p.agent_key AND rf.run_id = p.run_id
    LEFT JOIN work_item_recipients AS wir ON wir.work_item_ref = p.work_item_ref
    LEFT JOIN run_operated AS ro
      ON ro.agent_key = p.agent_key AND ro.run_id = p.run_id
     AND ro.recipient_key = wir.recipient_key
  ),
  association AS (
    SELECT u.ord, u.source_key, u.tokens,
           d.recipient_key,
           CASE WHEN d.recipient_key IS NULL THEN NULL
                WHEN COALESCE(uw.recipients, 0) = 1 THEN 'requestReceipt'
                WHEN uf.sole_recipient IS NOT NULL THEN 'agentPhaseRun'
                ELSE 'workItemRef' END AS method,
           CASE WHEN d.recipient_key IS NOT NULL THEN NULL
                WHEN COALESCE(uw.recipients, 0) > 1 THEN 'multiTargetRequest'
                ELSE 'noQualifyingEvidence' END AS reason
    FROM units AS u
    LEFT JOIN unit_writes AS uw ON uw.ord = u.ord
    LEFT JOIN unit_fallback AS uf ON uf.ord = u.ord
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN COALESCE(uw.recipients, 0) = 1 THEN uw.sole_recipient
        WHEN COALESCE(uw.recipients, 0) > 1 THEN NULL
        WHEN uf.by_ref IS NOT NULL AND uf.sole_recipient IS NOT NULL
             AND uf.by_ref <> uf.sole_recipient THEN NULL
        WHEN uf.sole_recipient IS NOT NULL THEN uf.sole_recipient
        ELSE uf.by_ref END AS recipient_key
    ) AS d
  )
`;
