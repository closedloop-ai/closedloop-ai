import { InvalidTokenCountError } from "@repo/lib/harness/token-counts";
import { writePersistentLog } from "../logging/durable-log-sink.js";
import { optionalTokenCountValue, tokenCountValue } from "./db-helpers.js";
import type { SqliteTokenEventRow } from "./db-row-types.js";
import type { SessionTraceSyncInput } from "./session-trace.js";

const TRACE_TOKEN_EVENT_LOG_SCOPE = "sync-source";

export function normalizeTraceTokenEvent(
  row: SqliteTokenEventRow,
  subdivisions?: TraceTokenCacheWriteSubdivisions
): SessionTraceSyncInput["tokenEvents"][number] {
  return {
    model: row.model,
    created_at: row.created_at,
    input_tokens: tokenCountValue(row.input_tokens, "trace.input"),
    output_tokens: tokenCountValue(row.output_tokens, "trace.output"),
    cache_read_tokens: tokenCountValue(
      row.cache_read_tokens,
      "trace.cache_read"
    ),
    cache_write_tokens: tokenCountValue(
      row.cache_write_tokens,
      "trace.cache_write"
    ),
    cache_write_5m_tokens: subdivisions
      ? subdivisions.cacheWrite5mTokens
      : optionalTokenCountValue(
          row.cache_write_5m_tokens,
          "trace.cache_write_5m"
        ),
    cache_write_1h_tokens: subdivisions
      ? subdivisions.cacheWrite1hTokens
      : optionalTokenCountValue(
          row.cache_write_1h_tokens,
          "trace.cache_write_1h"
        ),
    cost_usd_estimated: row.cost_usd_estimated,
    input_cost_usd_estimated: row.input_cost_usd_estimated,
    output_cost_usd_estimated: row.output_cost_usd_estimated,
    cache_read_cost_usd_estimated: row.cache_read_cost_usd_estimated,
    cache_creation_cost_usd_estimated: row.cache_creation_cost_usd_estimated,
  };
}

export function mapTraceTokenEvents(
  sessionId: string,
  rows: readonly SqliteTokenEventRow[]
): SessionTraceSyncInput["tokenEvents"] {
  return rows.map((row) =>
    normalizeTraceTokenEvent(row, {
      cacheWrite5mTokens: degradedOptionalTokenCount(
        sessionId,
        row.cache_write_5m_tokens,
        "trace.cache_write_5m"
      ),
      cacheWrite1hTokens: degradedOptionalTokenCount(
        sessionId,
        row.cache_write_1h_tokens,
        "trace.cache_write_1h"
      ),
    })
  );
}

type TraceTokenCacheWriteSubdivisions = {
  cacheWrite5mTokens: number | null;
  cacheWrite1hTokens: number | null;
};

function degradedOptionalTokenCount(
  sessionId: string,
  value: unknown,
  fieldName: string
): number | null {
  try {
    return optionalTokenCountValue(value, fieldName);
  } catch (error) {
    if (!(error instanceof InvalidTokenCountError)) {
      throw error;
    }
    writePersistentLog(
      "warn",
      TRACE_TOKEN_EVENT_LOG_SCOPE,
      `Degraded invalid ${fieldName} to null for session ${sessionId} (raw=${String(value)}); the session trace reports the tier as unknown instead of failing the hydration batch`
    );
    return null;
  }
}
