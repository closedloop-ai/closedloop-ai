import { Prisma, withDb } from "@repo/database";
import type { ActivitySegmentTokenEvent } from "@repo/lib/sessions/activity-segment-aggregation";
import { turnItemCostBreakpointsMs } from "@repo/lib/sessions/agent-session-detail-projection";
import { toNumber } from "@/lib/prisma-number";
import type { AgentSessionDetailRecord } from "./records";
import type { DetailTurnSource } from "./synced-payload";

/**
 * One session's token events summed between consecutive breakpoints, each sum
 * stamped at its earliest event. Fed to the cost attribution and the phase
 * aggregator in place of the raw events: both compare an event only against
 * breakpoint timestamps, so the sums attribute exactly as the rows would
 * (`agent-session-detail-projection.cost-breakpoints.test.ts`).
 */
export type TokenEventBucket = ActivitySegmentTokenEvent;

export type SessionTokenEventBucketRequest = {
  sessionId: string;
  breakpointsMs: readonly number[];
  /** Only token events at or after this instant. */
  fromMs?: number;
  /** Only token events before this instant. */
  beforeMs?: number;
};

/**
 * The breakpoints for one stored session: its turn boundaries and the bounds of
 * the activity tiling the projection bins against. The tiling bounds come from
 * the loaded rows rather than a re-read, because a concurrent sync can replace
 * the tiling between the two reads.
 */
export function tokenEventBucketRequest(input: {
  sessionId: string;
  turnSource: DetailTurnSource;
  activitySegmentRows?: AgentSessionDetailRecord["activitySegmentRows"];
}): SessionTokenEventBucketRequest {
  const segmentBoundsMs = (input.activitySegmentRows ?? []).flatMap(
    (segment) => [Number(segment.startMs), Number(segment.endMs)]
  );
  return {
    sessionId: input.sessionId,
    breakpointsMs: [
      ...turnItemCostBreakpointsMs(input.turnSource.turnInput),
      ...segmentBoundsMs,
    ],
  };
}

type TokenEventBucketRow = {
  sessionId: string;
  firstMs: bigint;
  costUsd: Prisma.Decimal | null;
  inputTokens: Prisma.Decimal;
  outputTokens: Prisma.Decimal;
  cacheReadTokens: Prisma.Decimal;
  cacheWriteTokens: Prisma.Decimal;
};

/** Every token event of each requested session, aggregated in one statement. */
export async function readSessionTokenEventBuckets(input: {
  organizationId: string;
  sessions: readonly SessionTokenEventBucketRequest[];
}): Promise<Map<string, TokenEventBucket[]>> {
  const buckets = new Map<string, TokenEventBucket[]>();
  if (input.sessions.length === 0) {
    return buckets;
  }
  const sessionIds = input.sessions.flatMap((session) =>
    session.breakpointsMs.map(() => session.sessionId)
  );
  const breakpointsMs = input.sessions.flatMap((session) =>
    session.breakpointsMs.map((ms) => BigInt(ms))
  );
  const requestedIds = input.sessions.map((session) => session.sessionId);
  const rangeFromMs = input.sessions.map((session) =>
    session.fromMs === undefined ? null : BigInt(session.fromMs)
  );
  const rangeBeforeMs = input.sessions.map((session) =>
    session.beforeMs === undefined ? null : BigInt(session.beforeMs)
  );
  const rows = await withDb((db) =>
    db.$queryRaw<TokenEventBucketRow[]>(Prisma.sql`
      WITH requested AS (
        SELECT requested.session_id, requested.ms
        FROM unnest(${sessionIds}::uuid[], ${breakpointsMs}::bigint[])
          AS requested(session_id, ms)
      ),
      breakpoints AS (
        SELECT
          requested.session_id,
          array_agg(DISTINCT requested.ms ORDER BY requested.ms) AS breaks
        FROM requested
        JOIN session_detail detail
          ON detail.artifact_id = requested.session_id
         AND detail.organization_id = ${input.organizationId}::uuid
        GROUP BY requested.session_id
      ),
      ranges AS (
        SELECT ranges.session_id, ranges.from_ms, ranges.before_ms
        FROM unnest(
          ${requestedIds}::uuid[],
          ${rangeFromMs}::bigint[],
          ${rangeBeforeMs}::bigint[]
        ) AS ranges(session_id, from_ms, before_ms)
      )
      SELECT
        token.agent_session_id AS "sessionId",
        min(token_ms.ms) AS "firstMs",
        sum(token.estimated_cost) AS "costUsd",
        sum(token.input_tokens) AS "inputTokens",
        sum(token.output_tokens) AS "outputTokens",
        sum(token.cache_read_tokens) AS "cacheReadTokens",
        sum(token.cache_write_tokens) AS "cacheWriteTokens"
      FROM breakpoints
      JOIN ranges ON ranges.session_id = breakpoints.session_id
      JOIN agent_session_token_events token
        ON token.agent_session_id = breakpoints.session_id
       -- An open bound is an infinite one rather than an IS NULL OR arm, so
       -- both bounds stay index conditions on (agent_session_id,
       -- event_created_at); an OR arm demotes them to a join filter that reads
       -- every token event of the session.
       AND token.event_created_at >= coalesce(
         timestamp 'epoch' + ranges.from_ms * interval '1 millisecond',
         '-infinity'::timestamp
       )
       AND token.event_created_at < coalesce(
         timestamp 'epoch' + ranges.before_ms * interval '1 millisecond',
         'infinity'::timestamp
       )
      CROSS JOIN LATERAL (
        SELECT (extract(epoch FROM token.event_created_at) * 1000)::bigint AS ms
      ) token_ms
      GROUP BY token.agent_session_id, width_bucket(token_ms.ms, breakpoints.breaks)
    `)
  );
  for (const row of rows) {
    const sessionBuckets = buckets.get(row.sessionId) ?? [];
    sessionBuckets.push({
      tMs: Number(row.firstMs),
      costUsd: toNumber(row.costUsd),
      inputTokens: toNumber(row.inputTokens),
      outputTokens: toNumber(row.outputTokens),
      cacheReadTokens: toNumber(row.cacheReadTokens),
      cacheWriteTokens: toNumber(row.cacheWriteTokens),
    });
    buckets.set(row.sessionId, sessionBuckets);
  }
  return buckets;
}
