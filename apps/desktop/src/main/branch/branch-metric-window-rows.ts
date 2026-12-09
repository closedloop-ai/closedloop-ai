import { compareStrings } from "@repo/lib/branches/branch-actor-sort";
import {
  type BranchMetricEventWindowRead,
  BranchMetricWindowCostClass,
  BranchMetricWindowNonFiniteCost,
  type BranchMetricWindowPassthroughRow,
  type BranchMetricWindowSumRow,
} from "../database/branch-metric-event-window-sums.js";
import { mapBranchUsageTokenCounts } from "../database/branch-usage-token-counts.js";
import type { BranchUsageTokenRow } from "../database/branch-usage-token-row.js";
import { writePersistentLog } from "../logging/durable-log-sink.js";

export function inWindowEventRows(
  read: BranchMetricEventWindowRead
): BranchUsageTokenRow[] {
  return [
    ...read.sums.map(summedEventRow),
    ...read.passthrough.map(passthroughEventRow),
  ].sort(compareEventRows);
}

function summedEventRow(row: BranchMetricWindowSumRow): BranchUsageTokenRow {
  if (row.tokenCountsInvalid) {
    writePersistentLog(
      "warn",
      "branch-reads",
      `Clamped invalid token counts to 0 in a group of ${row.eventCount} in-window event(s) of session ${row.sessionId}; degrading Branches display read instead of failing the view`
    );
  }
  const priced =
    row.costClass === BranchMetricWindowCostClass.Valid ||
    row.costClass === BranchMetricWindowCostClass.Negative;
  return {
    eventRowId: summedRowIdentity(row),
    sessionId: row.sessionId,
    model: SUMMED_EVENT_MODEL,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    cacheWrite5mTokens: null,
    cacheWrite1hTokens: null,
    billingMode: null,
    createdAt: row.representativeOccurredAt,
    sessionStartedAt: null,
    costUsdEstimated: summedCostUsd(row),
    ...(priced ? { costMicroCents: row.costMicroCents } : {}),
    ...(row.positiveCostEventCount > 0
      ? { positiveCostSignal: true as const }
      : {}),
    ...(row.duplicate ? { sourceIdentityWithheld: true as const } : {}),
    ...(row.tokenCountsInvalid ? { tokenCountsInvalid: true as const } : {}),
  };
}

function summedCostUsd(row: BranchMetricWindowSumRow): number | null {
  switch (row.costClass) {
    case BranchMetricWindowCostClass.Valid:
    case BranchMetricWindowCostClass.Negative:
      return row.costSum;
    case BranchMetricWindowCostClass.Null:
      return null;
    case BranchMetricWindowCostClass.NonFinite:
      return nonFiniteCostUsd(row.nonFiniteCost);
    default:
      return assertNever(row.costClass);
  }
}

function nonFiniteCostUsd(
  cost: BranchMetricWindowSumRow["nonFiniteCost"]
): number {
  if (cost === BranchMetricWindowNonFiniteCost.PositiveInfinity) {
    return Number.POSITIVE_INFINITY;
  }
  if (cost === BranchMetricWindowNonFiniteCost.NegativeInfinity) {
    return Number.NEGATIVE_INFINITY;
  }
  return Number.NaN;
}

function passthroughEventRow(
  row: BranchMetricWindowPassthroughRow
): BranchUsageTokenRow {
  return {
    eventRowId: row.eventRowId,
    eventFingerprint: row.eventFingerprint,
    sessionId: row.sessionId,
    model: row.model,
    ...mapBranchUsageTokenCounts(
      {
        input_tokens: row.inputTokens,
        output_tokens: row.outputTokens,
        cache_read_tokens: row.cacheReadTokens,
        cache_write_tokens: row.cacheWriteTokens,
      },
      "branch_event"
    ),
    cacheWrite5mTokens: null,
    cacheWrite1hTokens: null,
    billingMode: null,
    createdAt: row.createdAt,
    sessionStartedAt: null,
    costUsdEstimated: row.rawCost == null ? null : Number(row.rawCost),
  };
}

function summedRowIdentity(row: BranchMetricWindowSumRow): string {
  const segment = row.segmentId ?? "unsegmented";
  const repeat = row.duplicate ? ":repeat" : "";
  return `branch-metric-window:${row.sessionId}:${segment}:${row.bucket}:${row.costClass}${repeat}`;
}

function compareEventRows(
  left: BranchUsageTokenRow,
  right: BranchUsageTokenRow
): number {
  return (
    compareStrings(left.sessionId, right.sessionId) ||
    compareStrings(left.createdAt ?? "", right.createdAt ?? "") ||
    compareStrings(left.eventRowId ?? "", right.eventRowId ?? "")
  );
}

function assertNever(value: never): never {
  throw new Error(`unmapped in-window cost class: ${String(value)}`);
}

const SUMMED_EVENT_MODEL = "branch-metric-window-sum";
