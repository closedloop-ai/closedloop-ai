import { apportionCte } from "./apportion";

export const allocationDaysCtes = `
  proven_by_source AS (
    SELECT source_key, SUM(tokens) AS tokens FROM proofs GROUP BY source_key
  ),
  bucket_days AS (
    SELECT price_key, category, day, MIN(day) OVER (PARTITION BY price_key, category)
             AS earliest
    FROM units GROUP BY price_key, category, day
  ),
  unresolved AS (
    SELECT u.price_key, u.category, u.day,
           SUM(u.tokens - COALESCE(p.tokens, 0)) AS weight
    FROM units AS u LEFT JOIN proven_by_source AS p USING (source_key)
    GROUP BY u.price_key, u.category, u.day
  ),
  proven_days AS (
    SELECT p.recipient_key, u.price_key, u.category, u.day, SUM(p.tokens) AS tokens
    FROM proofs AS p JOIN units AS u USING (source_key)
    GROUP BY p.recipient_key, u.price_key, u.category, u.day
  ),
  jobs AS (
    SELECT recipient_key, price_key, category, 'estimatedTokens' AS kind,
           estimated_tokens AS total
    FROM shares WHERE estimated_tokens > 0
  ),
  weighted_days AS (
    SELECT j.*, u.day, u.weight
    FROM jobs AS j
    JOIN unresolved AS u USING (price_key, category)
    WHERE u.weight > 0
  ),
  job_entries AS (
    SELECT * FROM weighted_days
    UNION ALL
    SELECT j.*, b.earliest, 1
    FROM jobs AS j
    JOIN (SELECT DISTINCT price_key, category, earliest FROM bucket_days) AS b
      USING (price_key, category)
    WHERE NOT EXISTS (
      SELECT 1 FROM weighted_days AS w
      WHERE w.recipient_key = j.recipient_key AND w.price_key = j.price_key
        AND w.category = j.category AND w.kind = j.kind)
  ),
  ${apportionCte("placement", {
    source: "job_entries",
    partition: ["recipient_key", "price_key", "category", "kind"],
    total: "total",
    weight: "weight",
    tieBreak: ["to_char(day, 'YYYY-MM-DD')"],
  })},
  micro_jobs AS (
    SELECT recipient_key, price_key, 'estimatedMicros' AS kind,
           estimated_micros AS total
    FROM priced_pivot WHERE estimated_micros > 0
    UNION ALL
    SELECT recipient_key, price_key, 'provenMicros', proven_micros
    FROM priced_pivot WHERE proven_micros > 0
  ),
  event_days AS (
    SELECT event_ord, MIN(day) AS day FROM units GROUP BY event_ord
  ),
  proven_micro_days AS (
    SELECT er.recipient_key, em.price_key, d.day, SUM(em.micros) AS micros
    FROM event_micros AS em
    JOIN event_recipients AS er USING (event_ord)
    JOIN event_days AS d USING (event_ord)
    GROUP BY er.recipient_key, em.price_key, d.day
  ),
  unproven_micro_days AS (
    SELECT em.price_key, d.day, SUM(em.micros) AS micros
    FROM event_micros AS em
    JOIN event_days AS d USING (event_ord)
    WHERE NOT EXISTS (SELECT 1 FROM event_recipients AS er
                      WHERE er.event_ord = em.event_ord)
    GROUP BY em.price_key, d.day
  ),
  micro_weighted_days AS (
    SELECT j.*, u.day, u.micros AS weight
    FROM micro_jobs AS j
    JOIN unproven_micro_days AS u USING (price_key)
    WHERE j.kind = 'estimatedMicros' AND u.micros > 0
    UNION ALL
    SELECT j.*, p.day, p.micros
    FROM micro_jobs AS j
    JOIN proven_micro_days AS p USING (recipient_key, price_key)
    WHERE j.kind = 'provenMicros' AND p.micros > 0
  ),
  micro_entries AS (
    SELECT * FROM micro_weighted_days
    UNION ALL
    SELECT j.*, COALESCE(b.earliest, (SELECT MIN(day) FROM units)), 1
    FROM micro_jobs AS j
    LEFT JOIN (SELECT price_key, MIN(day) AS earliest
               FROM bucket_days GROUP BY price_key) AS b USING (price_key)
    WHERE NOT EXISTS (
      SELECT 1 FROM micro_weighted_days AS w
      WHERE w.recipient_key = j.recipient_key AND w.price_key = j.price_key
        AND w.kind = j.kind)
  ),
  ${apportionCte("micro_placement", {
    source: "micro_entries",
    partition: ["recipient_key", "price_key", "kind"],
    total: "total",
    weight: "weight",
    tieBreak: ["to_char(day, 'YYYY-MM-DD')"],
  })},
  placed AS (
    SELECT recipient_key, price_key, category, day, kind, share AS quantity
    FROM placement
    UNION ALL
    SELECT recipient_key, price_key, NULL::text, day, kind, share
    FROM micro_placement
    UNION ALL
    SELECT p.recipient_key, p.price_key, p.category, p.day, 'provenTokens', p.tokens
    FROM proven_days AS p
    JOIN shares AS s USING (recipient_key, price_key, category)
  ),
  cells AS (
    SELECT r.recipient_key, p.day,
           COALESCE(SUM(p.quantity) FILTER (WHERE p.kind = 'provenTokens'), 0)
             AS proven_tokens,
           COALESCE(SUM(p.quantity) FILTER (WHERE p.kind = 'estimatedTokens'), 0)
             AS estimated_tokens,
           COALESCE(SUM(p.quantity) FILTER (WHERE p.kind = 'provenMicros'), 0)
             AS proven_micros,
           COALESCE(SUM(p.quantity) FILTER (WHERE p.kind = 'estimatedMicros'), 0)
             AS estimated_micros,
           bool_or(p.quantity > 0 AND k.price_key IS NULL) AS priced_day
    FROM recipients AS r
    JOIN placed AS p USING (recipient_key)
    LEFT JOIN unpriced_keys AS k ON k.price_key = p.price_key
    GROUP BY r.recipient_key, p.day
  )
`;

const payloadDayInputCtes = `
  units AS (
    SELECT t.ord AS event_ord,
           t.u->>'sourceKey' AS source_key,
           t.u->>'priceKey' AS price_key,
           t.u->>'category' AS category,
           (t.u->>'tokens')::numeric AS tokens,
           (timestamp 'epoch' + (t.u->>'atMs')::numeric * interval '1 millisecond')::date
             AS day
    FROM input,
         jsonb_array_elements(input.doc->'units') WITH ORDINALITY AS t(u, ord)
  ),
  event_micros AS (
    SELECT t.ord AS event_ord,
           t.e->>'priceKey' AS price_key,
           round((t.e->>'cost')::numeric * 1000000) AS micros
    FROM input,
         jsonb_array_elements(input.doc->'priceEvents') WITH ORDINALITY AS t(e, ord)
    WHERE t.e->>'cost' IS NOT NULL
  ),
  proofs AS (
    SELECT p->>'sourceKey' AS source_key,
           p->>'recipientKey' AS recipient_key,
           (p->>'tokens')::numeric AS tokens
    FROM input, jsonb_array_elements(input.doc->'proofs') AS p
  ),
  event_recipients AS (
    SELECT u.event_ord, MIN(p.recipient_key) AS recipient_key
    FROM proofs AS p JOIN units AS u USING (source_key)
    GROUP BY u.event_ord
  ),
  shares AS (
    SELECT s->>'recipientKey' AS recipient_key,
           s->>'priceKey' AS price_key,
           s->>'category' AS category,
           (s->>'provenTokens')::numeric AS proven_tokens,
           (s->>'estimatedTokens')::numeric AS estimated_tokens
    FROM input, jsonb_array_elements(input.doc->'shares') AS s
  ),
  priced_pivot AS (
    SELECT s->>'recipientKey' AS recipient_key,
           s->>'priceKey' AS price_key,
           (s->>'provenMicros')::numeric AS proven_micros,
           (s->>'estimatedMicros')::numeric AS estimated_micros
    FROM input, jsonb_array_elements(input.doc->'priceShares') AS s
  ),
  recipients AS (
    SELECT r #>> '{}' AS recipient_key
    FROM input, jsonb_array_elements(input.doc->'recipients') AS r
  ),
  unpriced_keys AS (
    SELECT k #>> '{}' AS price_key
    FROM input, jsonb_array_elements(input.doc->'unpricedPriceKeys') AS k
  )
`;

export const ALLOCATION_DAYS_STATEMENT = `
    WITH input AS (SELECT $1::jsonb AS doc),
    ${payloadDayInputCtes},
    ${allocationDaysCtes}
    SELECT recipient_key AS "recipientKey",
           to_char(day, 'YYYY-MM-DD') AS day,
           proven_tokens::text AS "provenTokens",
           estimated_tokens::text AS "estimatedTokens",
           CASE WHEN priced_day AND (SELECT (doc->>'priced')::boolean FROM input)
                THEN proven_micros::text END AS "provenMicros",
           CASE WHEN priced_day AND (SELECT (doc->>'priced')::boolean FROM input)
                THEN estimated_micros::text END AS "estimatedMicros"
    FROM cells
    WHERE proven_tokens + estimated_tokens + proven_micros + estimated_micros > 0
    ORDER BY recipient_key COLLATE "C", day
  `;
