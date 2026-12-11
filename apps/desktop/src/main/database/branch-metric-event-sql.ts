export function summedTokenSql(column: string): string {
  return `CAST(TOTAL(CASE WHEN ${validTokenSql(column)} THEN COALESCE(${column}, 0) ELSE 0 END) AS TEXT)`;
}

export function invalidTokenSql(column: string): string {
  return `NOT (${validTokenSql(column)})`;
}

export function validTokenSql(column: string): string {
  return `(typeof(COALESCE(${column}, 0)) = 'integer' AND COALESCE(${column}, 0) >= 0 AND COALESCE(${column}, 0) <= ${MAX_SAFE_INTEGER})`;
}

export function finiteNumericSql(column: string): string {
  return `(${column} IS NOT NULL AND typeof(${column}) IN ('integer', 'real') AND ${column} BETWEEN -${MAX_FINITE_REAL} AND ${MAX_FINITE_REAL})`;
}

export function nonnegativeAggregate(value: unknown): {
  value: number;
  invalid: boolean;
} {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0
    ? { value: numeric, invalid: false }
    : { value: 0, invalid: true };
}

const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const MAX_FINITE_REAL = Number.MAX_VALUE;

export const EVIDENCE_BASE_COLUMNS = [
  "row_kind",
  "segment_id",
  "session_id",
  "phase",
  "start_ms",
  "sort_start_ms",
  "end_ms",
  "confidence",
  "event_side",
  "representative_occurred_at",
  "source_event_count",
  "valid_cost_event_count",
  "positive_cost_event_count",
  "invalid_cost_value_present",
  "cost_micro_cents",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "token_counts_invalid",
] as const;

export const WINDOW_SUM_COLUMNS = [
  "bucket",
  "cost_class",
  "is_duplicate",
  "cost_sum",
  "non_finite_cost",
  "event_row_id",
  "event_fingerprint",
  "model",
  "raw_cost",
] as const;

export type EvidenceColumn =
  | (typeof EVIDENCE_BASE_COLUMNS)[number]
  | (typeof WINDOW_SUM_COLUMNS)[number];

export function evidenceColumns(
  withWindow: boolean
): readonly EvidenceColumn[] {
  return withWindow
    ? [...EVIDENCE_BASE_COLUMNS, ...WINDOW_SUM_COLUMNS]
    : EVIDENCE_BASE_COLUMNS;
}

export function evidenceSelectListSql(
  columns: readonly EvidenceColumn[],
  values: Partial<Record<EvidenceColumn, string>>
): string {
  return columns
    .map((column) => `${values[column] ?? "NULL"} AS ${column}`)
    .join(",\n         ");
}

export type BoundSql = {
  sql: string;
  parameters: (string | null)[];
};

export function joinBoundSql(fragments: readonly BoundSql[]): BoundSql {
  return {
    sql: fragments.map((fragment) => fragment.sql).join(""),
    parameters: fragments.flatMap((fragment) => fragment.parameters),
  };
}
