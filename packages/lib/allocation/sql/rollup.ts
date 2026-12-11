import { ReconciliationFailureKind } from "../allocation-contract";
import { allocationDaysCtes } from "./days";
import { allocationResultRows } from "./statement";

export const allocationRollupCtes = `
  shares AS (
    SELECT recipient_key, price_key, category,
           proven AS proven_tokens, estimated AS estimated_tokens
    FROM bucket_shares
  ),
  ${allocationDaysCtes},
  coverage AS (
    SELECT (SELECT count(*) FROM units) AS unit_count,
           (SELECT min(at_ms) FROM units) AS min_at_ms,
           (SELECT max(at_ms) FROM units) AS max_at_ms,
           (SELECT COALESCE(SUM(input_tokens + output_tokens
                                + cache_read_tokens + cache_write_tokens), 0)
              FROM ev WHERE estimated_cost IS NULL) AS unpriced_tokens
  )
`;

export const ALLOCATION_ROLLUP_SELECT = `
    SELECT * FROM (
      SELECT 'error' AS part, -2 AS ord,
             '${ReconciliationFailureKind.AmbiguousSource}' AS detail,
             source_key AS "sourceKey", NULL::text AS "recipientKey",
             NULL::text AS "priceKey", NULL::text AS category,
             NULL::text AS a, NULL::text AS b, NULL::text AS c, NULL::text AS d
      FROM ambiguous WHERE source_key IS NOT NULL
      UNION ALL
      (SELECT 'error', -1, '${ReconciliationFailureKind.InvalidPrice}',
              'event:' || external_event_id, NULL, model, NULL,
              NULL, NULL, NULL, NULL
       FROM ev
       WHERE estimated_cost < 0 OR estimated_cost = 'NaN'::numeric
       ORDER BY evord LIMIT 1)
      UNION ALL
      ${allocationResultRows}
      UNION ALL
      SELECT 'coverage', 0, NULL, NULL, NULL, NULL, NULL,
             unit_count::text, min_at_ms::text, max_at_ms::text, NULL
      FROM coverage
      UNION ALL
      SELECT 'coverage', 1, NULL, NULL, NULL, NULL, NULL,
             unpriced_tokens::text, NULL, NULL, NULL
      FROM coverage
      UNION ALL
      SELECT 'day', 0, to_char(day, 'YYYY-MM-DD'), NULL, recipient_key, NULL, NULL,
             proven_tokens::text, estimated_tokens::text,
             CASE WHEN priced_day AND (SELECT micros FROM priced_total) IS NOT NULL
                  THEN proven_micros::text END,
             CASE WHEN priced_day AND (SELECT micros FROM priced_total) IS NOT NULL
                  THEN estimated_micros::text END
      FROM cells
      WHERE proven_tokens + estimated_tokens + proven_micros + estimated_micros > 0
    ) AS result
    ORDER BY part, ord, "priceKey" COLLATE "C", category COLLATE "C",
             "recipientKey" COLLATE "C", detail COLLATE "C"
`;
