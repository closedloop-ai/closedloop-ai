import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  type BranchPhaseAttributionCompletenessReason,
  BranchPhaseAttributionCompletenessReason as PhaseCompletenessReason,
} from "@repo/api/src/types/branch-phase-attribution";
import { Prisma, type PrismaClient } from "@repo/database";
import {
  type ActivitySegmentSpan,
  type ActivitySpendEvent,
  attributeBranchSessionActivity,
  MICRO_CENTS_PER_USD,
  microCentsToUsd,
} from "@repo/lib/branches/activity-attribution";
import {
  drainBranchActivityEvidenceUnavailable,
  reportBranchActivityEvidenceUnavailable,
} from "@/app/branches/branch-activity-evidence-unavailable-telemetry";

type ActivitySegmentReadClient = Pick<PrismaClient, "$queryRaw">;

export async function attachBranchActivitySegmentsBestEffort(
  db: ActivitySegmentReadClient,
  organizationId: string,
  sessions: BranchPageDetail["sessions"]
): Promise<BranchPhaseAttributionCompletenessReason[]> {
  drainBranchActivityEvidenceUnavailable();
  try {
    return await attachBranchActivitySegments(db, organizationId, sessions);
  } catch (error) {
    reportBranchActivityEvidenceUnavailable(organizationId, {
      sessionCount: sessions.length,
      errorName: error instanceof Error ? error.name : "unknown",
    });
    return [PhaseCompletenessReason.MissingActivitySegments];
  }
}

export async function attachBranchActivitySegments(
  db: ActivitySegmentReadClient,
  organizationId: string,
  sessions: BranchPageDetail["sessions"]
): Promise<BranchPhaseAttributionCompletenessReason[]> {
  const coverageReasons = new Set<BranchPhaseAttributionCompletenessReason>();
  const sessionIds = [...new Set(sessions.map((session) => session.sessionId))];
  if (sessionIds.length === 0) {
    return [];
  }
  const rows = await readSpanSpend(db, organizationId, sessionIds);
  const segmentRows = rows.filter(isSpanRow).sort(compareSpanRows);
  const spendRows = rows.filter((row) => !isSpanRow(row));
  const sessionsWithSegments = new Set(
    segmentRows.map((row) => row.agentSessionId)
  );
  if (sessionIds.some((sessionId) => !sessionsWithSegments.has(sessionId))) {
    coverageReasons.add(PhaseCompletenessReason.MissingActivitySegments);
  }

  const spansBySession = new Map<string, ActivitySegmentSpan[]>();
  for (const row of segmentRows) {
    const startMs = Number(row.startMs);
    const endMs = Number(row.endMs);
    if (!isValidActivityInterval(startMs, endMs)) {
      coverageReasons.add(PhaseCompletenessReason.MalformedEvidence);
    }
    const spans = spansBySession.get(row.agentSessionId) ?? [];
    spans.push({
      phase: row.phase,
      startMs,
      endMs,
      confidence: row.confidence,
    });
    spansBySession.set(row.agentSessionId, spans);
  }

  const { eventsBySession, invalidEventCount } = groupSpendRows(spendRows);
  if (invalidEventCount > 0) {
    coverageReasons.add(PhaseCompletenessReason.PricingIncomplete);
  }

  const activityBySession = new Map<
    string,
    ReturnType<typeof attributeBranchSessionActivity>
  >();
  for (const session of sessions) {
    const spans = spansBySession.get(session.sessionId);
    if (!spans) {
      continue;
    }
    let activity = activityBySession.get(session.sessionId);
    if (!activity) {
      activity = attributeBranchSessionActivity(
        spans,
        eventsBySession.get(session.sessionId) ?? []
      ).map((segment) => ({ ...segment }));
      activityBySession.set(session.sessionId, activity);
    }
    session.activitySegments = activity;
  }
  return [...coverageReasons];
}

function isValidActivityInterval(startMs: number, endMs: number): boolean {
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;
}

/**
 * Read the cohort's classifier spans and sum its token events into the spans
 * that cover them, in one statement and so one snapshot: the kernel re-places
 * each sum in the tiling this returns, which must be the tiling the sums were
 * placed in. Desktop's evidence read is one statement for the same reason
 * (`branch-metric-event-provenance.ts`). Org-scoped through the owning
 * Session's artifact: `artifacts` is the organization SSOT, so the join goes
 * through it rather than trusting `session_detail`'s denormalized copy.
 *
 * The span an event lands in is the one `attributeBranchSessionActivity`
 * picks, over the spans the kernel keeps (`end_ms > start_ms`): the first
 * covering span in start order. Each span owns the part of its interval no
 * earlier-starting span covers, `[max(start, every earlier end), end)`; those
 * parts are disjoint and ordered, so one sorted sweep over spans and events
 * places every event at once. A per-event span lookup cost events x spans on a
 * session with overlapping spans (ISS-15079). Events that fail
 * the kernel's validity check never reach a span and surface only in the
 * {@link SpendRowKind.Census} row's invalid count, which maps to
 * `PricingIncomplete`.
 *
 * The cohort crosses as ONE array bind, not a parameter per id (tamsinb on
 * #8791, recorded in `branch-analytics-rollup-completeness.ts`): past the
 * protocol's 65,535-parameter limit a statement fails to bind, and a read that
 * cannot run takes the whole Branch detail with it.
 *
 * Epoch-ms is `bigint` to share one sort key with the `bigint` span bounds; the
 * column is `timestamp(3)`, so the value is exact.
 * It is computed only for a finite instant, since `infinity` has no `bigint`
 * and would fail the whole statement.
 */
function readSpanSpend(
  db: ActivitySegmentReadClient,
  organizationId: string,
  sessionIds: string[]
): Promise<RawSpanSpendRow[]> {
  return db.$queryRaw<RawSpanSpendRow[]>(Prisma.sql`
    WITH authorized_sessions AS MATERIALIZED (
      SELECT session.artifact_id AS session_id
      FROM session_detail session
      JOIN artifacts artifact ON artifact.id = session.artifact_id
      WHERE artifact.id = ANY(${sessionIds}::uuid[])
        AND artifact.organization_id = ${organizationId}::uuid
    ), requested_spans AS (
      SELECT
        span.agent_session_id AS session_id,
        span.phase,
        span.start_ms,
        span.end_ms,
        span.confidence
      FROM agent_session_activity_segments span
      WHERE span.agent_session_id = ANY(ARRAY(SELECT session_id FROM authorized_sessions))
    ), requested_events AS (
      SELECT
        event.agent_session_id AS session_id,
        event.external_event_id <> '' AS identified,
        CASE WHEN isfinite(event.event_created_at)
          THEN (EXTRACT(EPOCH FROM event.event_created_at) * 1000)::bigint
        END AS t_ms,
        COALESCE(event.estimated_cost, 0) AS cost,
        event.input_tokens,
        event.output_tokens,
        event.cache_read_tokens,
        event.cache_write_tokens,
        (
          isfinite(event.event_created_at)
          AND COALESCE(event.estimated_cost, 0) >= 0
          AND COALESCE(event.estimated_cost, 0) <> 'NaN'::numeric
          AND event.input_tokens >= 0
          AND event.output_tokens >= 0
          AND event.cache_read_tokens >= 0
          AND event.cache_write_tokens >= 0
        ) AS valid
      FROM agent_session_token_events event
      WHERE event.agent_session_id = ANY(ARRAY(SELECT session_id FROM authorized_sessions))
    ), owned_spans AS (
      SELECT
        claimed.session_id,
        claimed.start_ms,
        claimed.end_ms,
        GREATEST(claimed.start_ms, claimed.earlier_end_ms) AS owned_from_ms
      FROM (
        SELECT
          span.session_id,
          span.start_ms,
          span.end_ms,
          MAX(span.end_ms) OVER (
            PARTITION BY span.session_id ORDER BY span.start_ms
            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
          ) AS earlier_end_ms
        FROM requested_spans span
        WHERE span.end_ms > span.start_ms
      ) claimed
      WHERE GREATEST(claimed.start_ms, claimed.earlier_end_ms) < claimed.end_ms
    ), timeline AS (
      SELECT
        owned.session_id,
        owned.owned_from_ms AS at_ms,
        0 AS kind,
        owned.start_ms AS span_start_ms,
        owned.end_ms AS span_end_ms,
        NULL::boolean AS identified,
        NULL::bigint AS t_ms,
        NULL::numeric AS cost,
        NULL::bigint AS input_tokens,
        NULL::bigint AS output_tokens,
        NULL::bigint AS cache_read_tokens,
        NULL::bigint AS cache_write_tokens
      FROM owned_spans owned
      UNION ALL
      SELECT
        event.session_id,
        event.t_ms,
        1,
        NULL,
        NULL,
        event.identified,
        event.t_ms,
        event.cost,
        event.input_tokens,
        event.output_tokens,
        event.cache_read_tokens,
        event.cache_write_tokens
      FROM requested_events event
      WHERE event.valid
    ), swept AS (
      SELECT
        timeline.*,
        MAX(timeline.span_start_ms) OVER sweep AS owner_start_ms,
        MAX(timeline.span_end_ms) OVER sweep AS owner_end_ms
      FROM timeline
      WINDOW sweep AS (
        PARTITION BY timeline.session_id ORDER BY timeline.at_ms, timeline.kind
        ROWS UNBOUNDED PRECEDING
      )
    ), placed_events AS (
      SELECT
        swept.session_id,
        swept.identified,
        swept.t_ms,
        swept.cost,
        swept.input_tokens,
        swept.output_tokens,
        swept.cache_read_tokens,
        swept.cache_write_tokens,
        CASE WHEN swept.t_ms < swept.owner_end_ms
          THEN swept.owner_start_ms
        END AS span_start_ms
      FROM swept
      WHERE swept.kind = 1
    )
    SELECT
      ${spanSpendSelectList({
        rowKind: `'${SpendRowKind.Spend}'`,
        agentSessionId: "placed.session_id::text",
        spanKey: "placed.span_start_ms::text",
        identified: "placed.identified",
        tMs: "MIN(placed.t_ms)::double precision",
        costMicroCents: `SUM(placed.cost * ${MICRO_CENTS_PER_USD})::double precision`,
        inputTokens: "SUM(placed.input_tokens)::double precision",
        outputTokens: "SUM(placed.output_tokens)::double precision",
        cacheReadTokens: "SUM(placed.cache_read_tokens)::double precision",
        cacheWriteTokens: "SUM(placed.cache_write_tokens)::double precision",
      })}
    FROM placed_events placed
    WHERE placed.span_start_ms IS NOT NULL
    GROUP BY placed.session_id, placed.span_start_ms, placed.identified
    UNION ALL
    SELECT
      ${spanSpendSelectList({
        rowKind: `'${SpendRowKind.Census}'`,
        invalidEventCount:
          "COUNT(*) FILTER (WHERE NOT valid)::double precision",
      })}
    FROM requested_events
    UNION ALL
    SELECT
      ${spanSpendSelectList({
        rowKind: `'${SpendRowKind.Span}'`,
        agentSessionId: "span.session_id::text",
        phase: "span.phase",
        startMs: "span.start_ms::double precision",
        endMs: "span.end_ms::double precision",
        confidence: "span.confidence",
      })}
    FROM requested_spans span
  `);
}

export const BRANCH_SPAN_SPEND_STATEMENT_MARKER = "AS span_start_ms";

type RawSpanSpendRow = {
  rowKind: SpendRowKind;

  invalidEventCount: number | null;
  agentSessionId: string | null;

  spanKey: string | null;
  identified: boolean | null;
  tMs: number | null;
  costMicroCents: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;

  phase: string | null;
  startMs: number | null;
  endMs: number | null;
  confidence: number | null;
};

type SpanRow = RawSpanSpendRow & {
  rowKind: typeof SpendRowKind.Span;
  agentSessionId: string;
  phase: string;
  startMs: number;
  endMs: number;
  confidence: number;
};

function isSpanRow(row: RawSpanSpendRow): row is SpanRow {
  return row.rowKind === SpendRowKind.Span;
}

function compareSpanRows(left: SpanRow, right: SpanRow): number {
  if (left.agentSessionId !== right.agentSessionId) {
    return left.agentSessionId < right.agentSessionId ? -1 : 1;
  }
  return left.startMs - right.startMs;
}

export const SpendRowKind = {
  Spend: "spend",
  Census: "census",
  Span: "span",
} as const;

export type SpendRowKind = (typeof SpendRowKind)[keyof typeof SpendRowKind];

function groupSpendRows(rows: readonly RawSpanSpendRow[]): {
  eventsBySession: Map<string, ActivitySpendEvent[]>;
  invalidEventCount: number;
} {
  const eventsBySession = new Map<string, ActivitySpendEvent[]>();
  let invalidEventCount = 0;
  for (const row of rows) {
    if (row.rowKind === SpendRowKind.Census) {
      invalidEventCount = Number(row.invalidEventCount ?? 0);
    } else if (row.agentSessionId !== null) {
      const events = eventsBySession.get(row.agentSessionId) ?? [];
      events.push(toSpanSpendEvent(row));
      eventsBySession.set(row.agentSessionId, events);
    }
  }
  return { eventsBySession, invalidEventCount };
}

function toSpanSpendEvent(row: RawSpanSpendRow): ActivitySpendEvent {
  return {
    tMs: Number(row.tMs),
    costUsd: microCentsToUsd(Number(row.costMicroCents ?? 0)),
    inputTokens: Number(row.inputTokens ?? 0),
    outputTokens: Number(row.outputTokens ?? 0),
    cacheReadTokens: Number(row.cacheReadTokens ?? 0),
    cacheWriteTokens: Number(row.cacheWriteTokens ?? 0),
    ...(row.identified
      ? { sourceId: `span:${row.agentSessionId}:${row.spanKey}` }
      : {}),
  };
}

export const SPAN_SPEND_COLUMN_NULL_TYPES: Record<
  keyof RawSpanSpendRow,
  string
> = {
  rowKind: "text",
  invalidEventCount: "double precision",
  agentSessionId: "text",
  spanKey: "text",
  identified: "boolean",
  tMs: "double precision",
  costMicroCents: "double precision",
  inputTokens: "double precision",
  outputTokens: "double precision",
  cacheReadTokens: "double precision",
  cacheWriteTokens: "double precision",
  phase: "text",
  startMs: "double precision",
  endMs: "double precision",
  confidence: "double precision",
};

function spanSpendSelectList(
  values: Partial<Record<keyof RawSpanSpendRow, string>>
): Prisma.Sql {
  return Prisma.raw(
    Object.entries(SPAN_SPEND_COLUMN_NULL_TYPES)
      .map(([column, nullType]) => {
        const value = isSpanSpendColumn(column) ? values[column] : undefined;
        return `${value ?? `NULL::${nullType}`} AS "${column}"`;
      })
      .join(",\n      ")
  );
}

function isSpanSpendColumn(column: string): column is keyof RawSpanSpendRow {
  return Object.hasOwn(SPAN_SPEND_COLUMN_NULL_TYPES, column);
}
