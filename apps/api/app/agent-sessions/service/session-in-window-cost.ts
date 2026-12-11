import {
  type SessionCostAggregate,
  sessionCostAggregateOf,
} from "@repo/api/src/types/session-cost-aggregate";
import { TokenCostCompleteness } from "@repo/api/src/types/token-cost-provenance";
import { Prisma, withDb } from "@repo/database";
import { ownedTokenEventSql } from "./attribution/session-allocation-owned-usage";
import {
  type SessionSummaryCohort,
  sessionSummaryCohortRecordRows,
} from "./session-summary-cohort";

type InWindowCensusRow = {
  populationCount: number;
  measuredCount: number;
  measuredCost: number | null;
};

/**
 * ISS-14615: "On Sessions, sum actual in-window estimated spend from the
 * matching source sessions once each, including spend without an eligible
 * recipient. Verify or add an in-window read rather than assuming the existing
 * session cohort headline has these semantics." The headline sums
 * `session_detail.estimated_cost`, each matched session's lifetime cost, so
 * this is the added read: token events whose `event_created_at` falls in the
 * request's range, from UTC midnight of the start day.
 *
 * The population is the cohort's logical sessions, counted once each; their
 * records are the cohort rows plus the copies folded into them, the records
 * the headline's merged-row usage already sums (ISS-12817), and an event two
 * copies hold counts once under the same owned-usage rule. A session with no
 * event in the window contributes a measured zero. A session is unmeasured
 * when one of its owned in-window events carries tokens and no price or a
 * partial or unavailable cost, or when it has stored usage but no token event
 * history at all; the total is then the measured sessions' subtotal beside the
 * coverage census.
 */
export async function readInWindowEstimatedCost(
  organizationId: string,
  cohort: SessionSummaryCohort,
  window: { startDate?: string; endDate?: string }
): Promise<SessionCostAggregate> {
  const records = sessionSummaryCohortRecordRows(organizationId, cohort);
  const [row] = await withDb((db) =>
    db.$queryRaw<InWindowCensusRow[]>(Prisma.sql`
      WITH logical AS (
        SELECT c.id AS logical_id FROM (${cohort.idSql}) c
      ),
      record AS (
        SELECT r.artifact_id,
               COALESCE(r.canonical_copy_id, r.artifact_id) AS logical_id,
               (r.input_tokens + r.output_tokens + r.cache_read_tokens
                + r.cache_write_tokens) > 0
                 OR COALESCE(r.estimated_cost, 0) > 0 AS has_stored_usage,
               EXISTS (
                 SELECT 1 FROM agent_session_token_events h
                 WHERE h.agent_session_id = r.artifact_id
               ) AS has_events
        FROM session_detail r
        WHERE r.organization_id = ${organizationId}::uuid
          AND r.artifact_id IN (SELECT rr.id FROM (${records.idSql}) rr)
      ),
      history AS (
        SELECT rec.logical_id,
               BOOL_OR(rec.has_stored_usage) AND NOT BOOL_OR(rec.has_events)
                 AS missing_events
        FROM record rec
        GROUP BY 1
      ),
      session_cost AS (
        SELECT rec.logical_id,
               -- numeric until the final sum: a float8 sum depends on the
               -- order the plan feeds it rows (ISS-15015).
               COALESCE(SUM(e.estimated_cost), 0) AS cost,
               COALESCE(BOOL_OR(
                 (e.estimated_cost IS NULL
                  AND (e.input_tokens + e.output_tokens
                       + e.cache_read_tokens + e.cache_write_tokens) > 0)
                 OR e.cost_completeness = ANY(${INCOMPLETE_COST}::text[])
               ), FALSE) AS unpriced
        FROM record rec
        JOIN session_detail rd ON rd.artifact_id = rec.artifact_id
        JOIN artifacts ra ON ra.id = rec.artifact_id
        JOIN agent_session_token_events e
          ON e.agent_session_id = rec.artifact_id
         ${windowBounds(window)}
        WHERE ${ownedTokenEventSql(organizationId, {
          record: Prisma.sql`rd`,
          recordArtifact: Prisma.sql`ra`,
          event: Prisma.sql`e`,
        })}
        GROUP BY 1
      ),
      census AS (
        SELECT l.logical_id,
               sc.cost,
               COALESCE(sc.unpriced, FALSE)
                 OR COALESCE(h.missing_events, FALSE) AS unmeasured
        FROM logical l
        LEFT JOIN session_cost sc ON sc.logical_id = l.logical_id
        LEFT JOIN history h ON h.logical_id = l.logical_id
      )
      SELECT
        COUNT(*)::int AS "populationCount",
        COUNT(*) FILTER (WHERE NOT unmeasured)::int AS "measuredCount",
        SUM(cost) FILTER (WHERE NOT unmeasured)::float8 AS "measuredCost"
      FROM census
    `)
  );
  return sessionCostAggregateOf({
    populationCount: row?.populationCount ?? 0,
    measuredCount: row?.measuredCount ?? 0,
    measuredTotalUsd: row?.measuredCost ?? 0,
  });
}

function windowBounds(window: {
  startDate?: string;
  endDate?: string;
}): Prisma.Sql {
  return Prisma.join(
    [
      window.startDate
        ? Prisma.sql`AND e.event_created_at >= date_trunc('day', ${new Date(window.startDate).toISOString()}::timestamp)`
        : Prisma.empty,
      window.endDate
        ? Prisma.sql`AND e.event_created_at < ${new Date(window.endDate).toISOString()}::timestamp`
        : Prisma.empty,
    ],
    " "
  );
}

/** Token-event cost evidence that is not a full price for the event. */
const INCOMPLETE_COST: readonly string[] = [
  TokenCostCompleteness.Partial,
  TokenCostCompleteness.Unavailable,
];
