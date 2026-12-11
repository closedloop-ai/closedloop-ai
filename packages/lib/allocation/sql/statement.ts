import { allocateCtes } from "./allocate";
import { associationCtes, payloadUnitsCte } from "./association";
import { payloadPriceEventCtes, priceCtes } from "./price";

export const allocationResultRows = `
      SELECT 'error' AS part, 0 AS ord, kind AS detail,
             source_key AS "sourceKey", recipient_key AS "recipientKey",
             price_key AS "priceKey", category,
             NULL::text AS a, NULL::text AS b, NULL::text AS c, NULL::text AS d
      FROM allocation_error
      UNION ALL
      SELECT 'price_error', 0, 'invalid_price', NULL, NULL, price_key, NULL,
             NULL, NULL, NULL, NULL
      FROM price_error
      UNION ALL
      SELECT 'bucket', 0, NULL, NULL, NULL, b.price_key, b.category,
             b.total::text, b.unattributed::text, NULL, NULL
      FROM bucket_totals AS b
      UNION ALL
      SELECT 'share', 0, NULL, NULL, s.recipient_key, s.price_key, s.category,
             s.proven::text, s.estimated::text, NULL, NULL
      FROM bucket_shares AS s
      UNION ALL
      SELECT 'price_bucket', 0, NULL, NULL, NULL, u.price_key, NULL,
             u.micros::text, NULL, NULL, NULL
      FROM priced_unattributed AS u
      UNION ALL
      SELECT 'price_share', 0, NULL, NULL, pv.recipient_key, pv.price_key, NULL,
             pv.proven_micros::text, pv.estimated_micros::text, NULL, NULL
      FROM priced_pivot AS pv
      UNION ALL
      SELECT 'recipient_price_coverage', 0, NULL, NULL, r.recipient_key, NULL, NULL,
             COALESCE(c.tokens, 0)::text, NULL, NULL, NULL
      FROM recipients AS r
      LEFT JOIN (
        SELECT p.recipient_key, SUM(p.tokens) AS tokens
        FROM proofs AS p
        JOIN units AS u ON u.ord = p.ord
        LEFT JOIN price_events AS e ON e.event_ord = u.event_ord
        WHERE e.cost IS NULL
        GROUP BY p.recipient_key
      ) AS c ON c.recipient_key = r.recipient_key
      WHERE (SELECT COALESCE((doc->>'includeRecipientPricingCoverage')::boolean, false)
             FROM input)
      UNION ALL
      SELECT 'recipient', 0, NULL, NULL, r.recipient_key, NULL, NULL,
             t.proven::text, t.estimated::text,
             m.proven_micros::text, m.estimated_micros::text
      FROM recipients AS r
      LEFT JOIN (SELECT recipient_key, SUM(proven) AS proven,
                        SUM(estimated) AS estimated
                 FROM bucket_shares GROUP BY recipient_key) AS t
        ON t.recipient_key = r.recipient_key
      LEFT JOIN (SELECT recipient_key, SUM(proven_micros) AS proven_micros,
                        SUM(estimated_micros) AS estimated_micros
                 FROM priced_pivot GROUP BY recipient_key) AS m
        ON m.recipient_key = r.recipient_key
      UNION ALL
      SELECT 'total', 0, NULL, NULL, NULL, NULL, NULL,
             (SELECT micros FROM priced_total)::text,
             (SELECT SUM(total) FROM bucket_totals)::text,
             (SELECT SUM(unattributed) FROM bucket_totals)::text,
             (SELECT SUM(micros) FROM priced_unattributed)::text
`;

export const ALLOCATION_STATEMENT = `
    WITH input AS (SELECT $1::jsonb AS doc),
    ${payloadUnitsCte},
    ${associationCtes},
    ${allocateCtes},
    ${payloadPriceEventCtes},
    ${priceCtes}
    SELECT * FROM (
      ${allocationResultRows}
      UNION ALL
      SELECT 'proof', ord, method, source_key, recipient_key, NULL, NULL,
             tokens::text, NULL, NULL, NULL
      FROM association WHERE recipient_key IS NOT NULL
      UNION ALL
      SELECT 'unproven', ord, reason, source_key, NULL, NULL, NULL,
             NULL, NULL, NULL, NULL
      FROM association WHERE recipient_key IS NULL
    ) AS result
    ORDER BY part, ord, "priceKey" COLLATE "C", category COLLATE "C",
             "recipientKey" COLLATE "C"
`;
