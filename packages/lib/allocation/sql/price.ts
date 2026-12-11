import { apportionCte } from "./apportion";

export const payloadPriceEventCtes = `
  price_events AS (
    SELECT t.ord AS event_ord,
           t.e->>'priceKey' AS price_key,
           (t.e->>'cost')::numeric AS cost
    FROM input,
         jsonb_array_elements(
           CASE WHEN jsonb_typeof(input.doc->'pricing') = 'object'
                THEN input.doc->'pricing'->'events' ELSE '[]'::jsonb END
         ) WITH ORDINALITY AS t(e, ord)
  )
`;

export const priceCtes = `
  unpriced_keys AS (
    SELECT DISTINCT price_key FROM price_events WHERE cost IS NULL
  ),
  event_micros AS (
    SELECT event_ord, price_key, round(cost * 1000000) AS micros
    FROM price_events WHERE cost IS NOT NULL
  ),
  priced_total AS (
    SELECT SUM(micros) AS micros FROM event_micros
  ),
  priced_keys AS (
    SELECT DISTINCT price_key FROM event_micros
  ),
  event_recipients AS (
    SELECT u.event_ord, MIN(p.recipient_key) AS recipient_key
    FROM proofs AS p JOIN units AS u ON u.ord = p.ord
    GROUP BY u.event_ord
  ),
  proven_micros AS (
    SELECT em.price_key, er.recipient_key, SUM(em.micros) AS micros
    FROM event_micros AS em
    JOIN event_recipients AS er USING (event_ord)
    GROUP BY em.price_key, er.recipient_key
  ),
  unproven_pool AS (
    SELECT em.price_key, SUM(em.micros) AS micros
    FROM event_micros AS em
    WHERE NOT EXISTS (SELECT 1 FROM event_recipients AS er
                      WHERE er.event_ord = em.event_ord)
    GROUP BY em.price_key
  ),
  estimate_weights AS (
    SELECT price_key, recipient_key, SUM(estimated) AS weight
    FROM bucket_shares GROUP BY price_key, recipient_key
  ),
  estimated_keys AS (
    SELECT DISTINCT price_key FROM estimate_weights WHERE weight > 0
  ),
  session_weights AS (
    SELECT recipient_key, SUM(proven + estimated) AS weight
    FROM bucket_shares GROUP BY recipient_key
  ),
  pool_weights AS (
    SELECT w.price_key, w.recipient_key, w.weight
    FROM estimate_weights AS w JOIN estimated_keys USING (price_key)
    UNION ALL
    SELECT p.price_key, s.recipient_key, s.weight
    FROM unproven_pool AS p CROSS JOIN session_weights AS s
    WHERE NOT EXISTS (SELECT 1 FROM estimated_keys AS k
                      WHERE k.price_key = p.price_key)
  ),
  pool_entries AS (
    SELECT p.price_key, p.micros AS total, w.recipient_key, w.weight
    FROM unproven_pool AS p
    JOIN pool_weights AS w USING (price_key)
  ),
  ${apportionCte("pool_split", {
    source: "pool_entries",
    partition: ["price_key"],
    total: "total",
    weight: "weight",
    tieBreak: ["recipient_key"],
  })},
  price_error AS (
    SELECT p.price_key
    FROM unproven_pool AS p
    WHERE p.micros > 0
      AND EXISTS (SELECT 1 FROM recipients)
      AND NOT EXISTS (SELECT 1 FROM pool_weights AS w
                      WHERE w.price_key = p.price_key AND w.weight > 0)
    ORDER BY p.price_key COLLATE "C"
    LIMIT 1
  ),
  priced_pivot AS (
    SELECT k.price_key, r.recipient_key,
           COALESCE(pm.micros, 0) AS proven_micros,
           COALESCE(ps.share, 0) AS estimated_micros
    FROM priced_keys AS k
    CROSS JOIN recipients AS r
    LEFT JOIN proven_micros AS pm
      ON pm.price_key = k.price_key AND pm.recipient_key = r.recipient_key
    LEFT JOIN pool_split AS ps
      ON ps.price_key = k.price_key AND ps.recipient_key = r.recipient_key
  ),
  priced_unattributed AS (
    SELECT k.price_key,
           CASE WHEN (SELECT COUNT(*) FROM recipients) = 0
                THEN COALESCE(p.micros, 0) ELSE 0 END AS micros
    FROM priced_keys AS k
    LEFT JOIN unproven_pool AS p USING (price_key)
  )
`;
