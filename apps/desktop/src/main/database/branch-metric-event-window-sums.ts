import { MICRO_CENTS_PER_USD } from "@repo/lib/branches/activity-attribution";
import {
  type BoundSql,
  evidenceColumns,
  evidenceSelectListSql,
  finiteNumericSql,
  nonnegativeAggregate,
  summedTokenSql,
  validTokenSql,
} from "./branch-metric-event-sql.js";
import { branchUsageEventFingerprintSql } from "./branch-usage-event-fingerprint.js";
import { CANONICAL_INSTANT_RE } from "./branch-usage-event-window-sql.js";
import { CANONICAL_UTC_TIMESTAMP_GLOB_SQL } from "./session-timestamp-form.js";

export type BranchMetricEventWindowRequest = {
  startIso?: string;
  endIso?: string;
  bucketBoundaries: readonly string[];
};

export const BranchMetricWindowCostClass = {
  Valid: "valid",
  Negative: "negative",
  NonFinite: "non_finite",
  Null: "null",
} as const;

export type BranchMetricWindowCostClass =
  (typeof BranchMetricWindowCostClass)[keyof typeof BranchMetricWindowCostClass];

export const BranchMetricWindowNonFiniteCost = {
  PositiveInfinity: "positive_infinity",
  NegativeInfinity: "negative_infinity",
  NotANumber: "not_a_number",
} as const;

export type BranchMetricWindowNonFiniteCost =
  (typeof BranchMetricWindowNonFiniteCost)[keyof typeof BranchMetricWindowNonFiniteCost];

export type BranchMetricWindowSumRow = {
  sessionId: string;
  segmentId: string | null;
  bucket: number;
  costClass: BranchMetricWindowCostClass;
  duplicate: boolean;
  representativeOccurredAt: string;
  eventCount: number;
  positiveCostEventCount: number;
  costSum: number | null;
  costMicroCents: number;
  nonFiniteCost: BranchMetricWindowNonFiniteCost | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  tokenCountsInvalid: boolean;
};

export type BranchMetricWindowPassthroughRow = {
  eventRowId: string;
  eventFingerprint: string;
  sessionId: string;
  model: string;
  createdAt: string | null;
  rawCost: unknown;
  inputTokens: string | null;
  outputTokens: string | null;
  cacheReadTokens: string | null;
  cacheWriteTokens: string | null;
};

export type BranchMetricEventWindowRead = {
  sums: BranchMetricWindowSumRow[];
  passthrough: BranchMetricWindowPassthroughRow[];
};

export function windowSumCtes(
  sessionSubquery: string,
  request: BranchMetricEventWindowRequest
): BoundSql {
  return {
    sql: windowSumCtesSql(sessionSubquery),
    parameters: [
      canonicalBoundOrNull(request.startIso),
      canonicalBoundOrNull(request.endIso),
      JSON.stringify(
        [...new Set(request.bucketBoundaries)]
          .filter((bound) => CANONICAL_INSTANT_RE.test(bound))
          .sort()
      ),
    ],
  };
}

function windowSumCtesSql(sessionSubquery: string): string {
  return `window_bounds(start_iso, end_iso, bounds_json) AS (
         VALUES (?, ?, ?)
       ), bucket_bounds AS MATERIALIZED (
         SELECT value AS bound
         FROM json_each((SELECT bounds_json FROM window_bounds))
       ), window_population AS (
         SELECT
           te.rowid AS event_row_id,
           te.*,
           (
             te.created_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
             AND substr(te.created_at, 12, 2) <= '23'
             AND strftime('%Y-%m-%dT%H:%M:%fZ', te.created_at) IS te.created_at
           ) IS 1 AS canonical_instant
         FROM token_events te
         JOIN sessions s ON s.id = te.session_id
         WHERE te.session_id IN (${sessionSubquery})
       ), in_window_events AS (
         SELECT
           events.session_id,
           events.created_at,
           events.cost_usd_estimated,
           events.input_tokens,
           events.output_tokens,
           events.cache_read_tokens,
           events.cache_write_tokens,
           (
             SELECT candidate.id
             FROM admitted_activity_segments candidate
             WHERE candidate.session_id = events.session_id
               AND (CAST(strftime('%s', events.created_at) AS INTEGER) * 1000 +
                 CAST(substr(events.created_at, 21, 3) AS INTEGER))
                 >= candidate.start_ms
               AND (CAST(strftime('%s', events.created_at) AS INTEGER) * 1000 +
                 CAST(substr(events.created_at, 21, 3) AS INTEGER))
                 < candidate.end_ms
             ORDER BY candidate.start_ms ASC, candidate.id ASC
             LIMIT 1
           ) AS segment_id,
           (SELECT COUNT(*) FROM bucket_bounds WHERE bound < events.created_at) * 2
             + (SELECT COUNT(*) FROM bucket_bounds WHERE bound = events.created_at)
             AS bucket,
           ${costClassSql("events.cost_usd_estimated")} AS cost_class,
           (
             events.transport_id IS NULL
             AND EXISTS (
               SELECT 1
               FROM token_events earlier
               WHERE earlier.session_id = events.session_id
                 AND earlier.created_at = events.created_at
                 AND earlier.transport_id IS NULL
                 AND earlier.rowid < events.event_row_id
                 AND ${branchUsageEventFingerprintSql("earlier")} =
                   ${branchUsageEventFingerprintSql("events")}
             )
           ) AS is_duplicate
         FROM window_population events
         CROSS JOIN window_bounds
         WHERE events.canonical_instant
           AND ${textCostSql("events.cost_usd_estimated")} IS 0
           AND (window_bounds.start_iso IS NULL
             OR events.created_at >= window_bounds.start_iso)
           AND (window_bounds.end_iso IS NULL
             OR events.created_at <= window_bounds.end_iso)
       ), window_sums AS (
         SELECT
           session_id, segment_id, bucket, cost_class, is_duplicate,
           MIN(created_at) AS representative_occurred_at,
           COUNT(*) AS source_event_count,
           SUM(CASE WHEN cost_usd_estimated > 0 THEN 1 ELSE 0 END)
             AS positive_cost_event_count,
           TOTAL(CASE
             WHEN cost_class IN ('${BranchMetricWindowCostClass.Valid}', '${BranchMetricWindowCostClass.Negative}')
               THEN cost_usd_estimated
           END) AS cost_sum,
           CAST(SUM(CASE
             WHEN cost_class IN ('${BranchMetricWindowCostClass.Valid}', '${BranchMetricWindowCostClass.Negative}')
               THEN ${jsRoundSql(`cost_usd_estimated * ${MICRO_CENTS_PER_USD}`)}
             ELSE 0
           END) AS TEXT) AS cost_micro_cents,
           ${nonFiniteCostSql()} AS non_finite_cost,
           ${summedTokenSql("input_tokens")} AS input_tokens,
           ${summedTokenSql("output_tokens")} AS output_tokens,
           ${summedTokenSql("cache_read_tokens")} AS cache_read_tokens,
           ${summedTokenSql("cache_write_tokens")} AS cache_write_tokens,
           MAX(CASE WHEN
             NOT ${validTokenSql("input_tokens")}
             OR NOT ${validTokenSql("output_tokens")}
             OR NOT ${validTokenSql("cache_read_tokens")}
             OR NOT ${validTokenSql("cache_write_tokens")}
             THEN 1 ELSE 0
           END) AS token_counts_invalid
         FROM in_window_events
         GROUP BY session_id, segment_id, bucket, cost_class, is_duplicate
       )`;
}

export function windowSumArmsSql(): string {
  const columns = evidenceColumns(true);
  return `SELECT
         ${evidenceSelectListSql(columns, {
           row_kind: `'${WindowRowKind.Sum}'`,
           segment_id: "segment_id",
           session_id: "session_id",
           representative_occurred_at: "representative_occurred_at",
           source_event_count: "source_event_count",
           positive_cost_event_count: "positive_cost_event_count",
           cost_micro_cents: "cost_micro_cents",
           input_tokens: "input_tokens",
           output_tokens: "output_tokens",
           cache_read_tokens: "cache_read_tokens",
           cache_write_tokens: "cache_write_tokens",
           token_counts_invalid: "token_counts_invalid",
           bucket: "bucket",
           cost_class: "cost_class",
           is_duplicate: "is_duplicate",
           cost_sum: "cost_sum",
           non_finite_cost: "non_finite_cost",
         })}
       FROM window_sums
       UNION ALL
       SELECT
         ${evidenceSelectListSql(columns, {
           row_kind: `'${WindowRowKind.Passthrough}'`,
           session_id: "events.session_id",
           representative_occurred_at: "events.created_at",
           input_tokens: "CAST(COALESCE(events.input_tokens, 0) AS TEXT)",
           output_tokens: "CAST(COALESCE(events.output_tokens, 0) AS TEXT)",
           cache_read_tokens:
             "CAST(COALESCE(events.cache_read_tokens, 0) AS TEXT)",
           cache_write_tokens:
             "CAST(COALESCE(events.cache_write_tokens, 0) AS TEXT)",
           event_row_id: "CAST(events.event_row_id AS TEXT)",
           event_fingerprint: branchUsageEventFingerprintSql("events"),
           model: "events.model",
           raw_cost: "events.cost_usd_estimated",
         })}
       FROM window_population events
       CROSS JOIN window_bounds
       WHERE NOT events.canonical_instant
         OR (${textCostSql("events.cost_usd_estimated")} IS 1
           AND (window_bounds.start_iso IS NULL
             OR events.created_at >= window_bounds.start_iso)
           AND (window_bounds.end_iso IS NULL
             OR events.created_at <= window_bounds.end_iso))`;
}

export function mapWindowRows(
  rows: readonly Record<string, unknown>[]
): BranchMetricEventWindowRead {
  const read: BranchMetricEventWindowRead = { sums: [], passthrough: [] };
  for (const row of rows) {
    if (row.row_kind === WindowRowKind.Sum) {
      read.sums.push(mapSumRow(row));
    } else if (row.row_kind === WindowRowKind.Passthrough) {
      read.passthrough.push(mapPassthroughRow(row));
    }
  }
  return read;
}

export function emptyBranchMetricEventWindowRead(): BranchMetricEventWindowRead {
  return { sums: [], passthrough: [] };
}

export const WindowRowKind = {
  Sum: "window_sum",
  Passthrough: "window_passthrough",
} as const;
export type WindowRowKind = (typeof WindowRowKind)[keyof typeof WindowRowKind];

function canonicalBoundOrNull(bound: string | undefined): string | null {
  return bound && CANONICAL_INSTANT_RE.test(bound) ? bound : null;
}

function mapSumRow(row: Record<string, unknown>): BranchMetricWindowSumRow {
  const input = nonnegativeAggregate(row.input_tokens);
  const output = nonnegativeAggregate(row.output_tokens);
  const cacheRead = nonnegativeAggregate(row.cache_read_tokens);
  const cacheWrite = nonnegativeAggregate(row.cache_write_tokens);
  return {
    sessionId: String(row.session_id),
    segmentId: row.segment_id == null ? null : String(row.segment_id),
    bucket: Number(row.bucket),
    costClass: toCostClass(row.cost_class),
    duplicate: Number(row.is_duplicate) > 0,
    representativeOccurredAt: String(row.representative_occurred_at),
    eventCount: Number(row.source_event_count),
    positiveCostEventCount: Number(row.positive_cost_event_count),
    costSum: row.cost_sum == null ? null : Number(row.cost_sum),
    costMicroCents: Number(row.cost_micro_cents),
    nonFiniteCost: toNonFiniteCost(row.non_finite_cost),
    inputTokens: input.value,
    outputTokens: output.value,
    cacheReadTokens: cacheRead.value,
    cacheWriteTokens: cacheWrite.value,
    tokenCountsInvalid:
      Number(row.token_counts_invalid) > 0 ||
      input.invalid ||
      output.invalid ||
      cacheRead.invalid ||
      cacheWrite.invalid,
  };
}

function mapPassthroughRow(
  row: Record<string, unknown>
): BranchMetricWindowPassthroughRow {
  return {
    eventRowId: String(row.event_row_id),
    eventFingerprint: String(row.event_fingerprint),
    sessionId: String(row.session_id),
    model: String(row.model),
    createdAt:
      row.representative_occurred_at == null
        ? null
        : String(row.representative_occurred_at),
    rawCost: row.raw_cost,
    inputTokens: textOrNull(row.input_tokens),
    outputTokens: textOrNull(row.output_tokens),
    cacheReadTokens: textOrNull(row.cache_read_tokens),
    cacheWriteTokens: textOrNull(row.cache_write_tokens),
  };
}

function textOrNull(value: unknown): string | null {
  return value == null ? null : String(value);
}

function toCostClass(value: unknown): BranchMetricWindowCostClass {
  for (const costClass of Object.values(BranchMetricWindowCostClass)) {
    if (value === costClass) {
      return costClass;
    }
  }
  return BranchMetricWindowCostClass.NonFinite;
}

function toNonFiniteCost(
  value: unknown
): BranchMetricWindowNonFiniteCost | null {
  for (const cost of Object.values(BranchMetricWindowNonFiniteCost)) {
    if (value === cost) {
      return cost;
    }
  }
  return null;
}

function costClassSql(column: string): string {
  return `CASE
             WHEN ${column} IS NULL THEN '${BranchMetricWindowCostClass.Null}'
             WHEN ${finiteNumericSql(column)}
               THEN CASE WHEN ${column} >= 0
                 THEN '${BranchMetricWindowCostClass.Valid}'
                 ELSE '${BranchMetricWindowCostClass.Negative}'
               END
             ELSE '${BranchMetricWindowCostClass.NonFinite}'
           END`;
}

function nonFiniteCostSql(): string {
  const nonFinite = `cost_class = '${BranchMetricWindowCostClass.NonFinite}'`;
  const positive = `MAX(CASE WHEN ${nonFinite} AND typeof(cost_usd_estimated) = 'real' AND cost_usd_estimated > 0 THEN 1 ELSE 0 END)`;
  const negative = `MAX(CASE WHEN ${nonFinite} AND typeof(cost_usd_estimated) = 'real' AND cost_usd_estimated < 0 THEN 1 ELSE 0 END)`;
  return `CASE
             WHEN ${positive} = 1 AND ${negative} = 1
               THEN '${BranchMetricWindowNonFiniteCost.NotANumber}'
             WHEN ${positive} = 1
               THEN '${BranchMetricWindowNonFiniteCost.PositiveInfinity}'
             WHEN ${negative} = 1
               THEN '${BranchMetricWindowNonFiniteCost.NegativeInfinity}'
           END`;
}

function jsRoundSql(expression: string): string {
  const rounded = `ROUND(${expression})`;
  return `(${rounded} + CASE
             WHEN (${expression}) - ${rounded} = 0.5 THEN 1
             WHEN ${rounded} - (${expression}) > 0.5 THEN -1
             ELSE 0
           END)`;
}

function textCostSql(column: string): string {
  return `(typeof(${column}) IN ('text', 'blob'))`;
}
