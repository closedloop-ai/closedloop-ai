import { apportionCte } from "./apportion";

export const allocateCtes = `
  proofs AS (
    SELECT ord, source_key, recipient_key, tokens, method
    FROM association WHERE recipient_key IS NOT NULL
  ),
  unit_checks AS (
    SELECT u.ord, u.source_key, u.price_key, u.category,
           ROW_NUMBER() OVER (PARTITION BY u.source_key ORDER BY u.ord) > 1 AS duplicate,
           NOT (u.tokens IS NOT NULL AND u.tokens >= 0
                AND u.tokens = trunc(u.tokens)
                AND u.tokens <= 9007199254740991) AS bad_tokens
    FROM units AS u
  ),
  unknown_recipient_proofs AS (
    SELECT p.ord, p.source_key, p.recipient_key
    FROM proofs AS p
    WHERE NOT EXISTS (SELECT 1 FROM recipient_list r
                      WHERE r.recipient_key = p.recipient_key)
  ),
  allocation_errors AS (
    SELECT 1 AS stage, ord AS position,
           CASE WHEN duplicate THEN 'duplicate_source' ELSE 'invalid_tokens' END AS kind,
           source_key, NULL::text AS recipient_key, price_key, category
    FROM unit_checks WHERE duplicate OR bad_tokens
    UNION ALL
    (SELECT 2, 0, 'duplicate_recipient', NULL, recipient_key, NULL, NULL
     FROM recipient_list GROUP BY recipient_key HAVING COUNT(*) > 1
     ORDER BY recipient_key COLLATE "C" LIMIT 1)
    UNION ALL
    SELECT 3, ord, 'unknown_recipient', source_key, recipient_key, NULL, NULL
    FROM unknown_recipient_proofs
  ),
  allocation_error AS (
    SELECT kind, source_key, recipient_key, price_key, category
    FROM allocation_errors ORDER BY stage, position LIMIT 1
  ),
  recipients AS (
    SELECT DISTINCT recipient_key FROM recipient_list
  ),
  buckets AS (
    SELECT price_key, category, SUM(tokens) AS total
    FROM units GROUP BY price_key, category
  ),
  proven AS (
    SELECT u.price_key, u.category, p.recipient_key, SUM(p.tokens) AS tokens
    FROM proofs AS p
    JOIN units AS u ON u.ord = p.ord
    GROUP BY u.price_key, u.category, p.recipient_key
  ),
  weights AS (
    SELECT r.recipient_key, COALESCE(SUM(p.tokens), 0) AS weight
    FROM recipients AS r
    LEFT JOIN proofs AS p ON p.recipient_key = r.recipient_key
    GROUP BY r.recipient_key
  ),
  any_proven AS (
    SELECT COALESCE(bool_or(weight > 0), false) AS yes FROM weights
  ),
  remainders AS (
    SELECT b.price_key, b.category, b.total,
           b.total - COALESCE(SUM(pr.tokens), 0) AS remainder
    FROM buckets AS b
    LEFT JOIN proven AS pr USING (price_key, category)
    GROUP BY b.price_key, b.category, b.total
  ),
  estimate_entries AS (
    SELECT rem.price_key, rem.category, rem.remainder, w.recipient_key,
           CASE WHEN ap.yes THEN w.weight ELSE 1 END AS weight
    FROM remainders AS rem
    CROSS JOIN weights AS w
    CROSS JOIN any_proven AS ap
    WHERE NOT ap.yes OR w.weight > 0
  ),
  ${apportionCte("estimate_split", {
    source: "estimate_entries",
    partition: ["price_key", "category"],
    total: "remainder",
    weight: "weight",
    tieBreak: ["recipient_key"],
  })},
  bucket_totals AS (
    SELECT rem.price_key, rem.category, rem.total,
           CASE WHEN (SELECT COUNT(*) FROM recipients) = 0
                THEN rem.remainder ELSE 0 END AS unattributed
    FROM remainders AS rem
  ),
  bucket_shares AS (
    SELECT b.price_key, b.category, r.recipient_key,
           COALESCE(pr.tokens, 0) AS proven,
           COALESCE(est.share, 0) AS estimated
    FROM buckets AS b
    CROSS JOIN recipients AS r
    LEFT JOIN proven AS pr
      ON pr.price_key = b.price_key AND pr.category = b.category
     AND pr.recipient_key = r.recipient_key
    LEFT JOIN estimate_split AS est
      ON est.price_key = b.price_key AND est.category = b.category
     AND est.recipient_key = r.recipient_key
  )
`;
