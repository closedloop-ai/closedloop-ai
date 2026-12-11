import { DeliveryMatchOutcome } from "@repo/database";
import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { SegmentCompleteness } from "@repo/pensero/delivery-client";

export const PenseroBackfillDegradedReason = {
  TruncationSignalled: "truncation_signalled",
  PlanTruncated: "plan_truncated",
  ContinuationPending: "continuation_pending",
  SweepBudgetExhausted: "sweep_budget_exhausted",
} as const;
export type PenseroBackfillDegradedReason =
  (typeof PenseroBackfillDegradedReason)[keyof typeof PenseroBackfillDegradedReason];

export type PenseroBackfillOutcomeCounts = Record<DeliveryMatchOutcome, number>;

type PenseroBackfillRunMetric = {
  metric: typeof FilterToken.PenseroBackfillRun;
  orgId: string;
  value: number;
  daysSucceeded: number;
  daysFailed: number;
  rowsWritten: number;
  artifactAssociationsWritten: number;
  peopleUnbridged: number;
  matched: number;
  noCounterpart: number;
  ambiguous: number;
  unmatchable: number;
  pendingReference: number;
};

type PenseroBackfillDayFailedMetric = {
  metric: typeof FilterToken.PenseroBackfillDayFailed;
  orgId: string;
  day: string;
  count: number;
};

type PenseroBackfillDegradedMetric = {
  metric: typeof FilterToken.PenseroBackfillDegraded;
  orgId: string;
  reason: PenseroBackfillDegradedReason;
  count: number;
};

export function emitPenseroBackfillRun(sample: {
  orgId: string;
  daysAttempted: number;
  daysSucceeded: number;
  daysFailed: number;
  rowsWritten: number;
  artifactAssociationsWritten: number;
  peopleUnbridged: number;
  outcomeCounts: PenseroBackfillOutcomeCounts;
}): void {
  emitTelemetryMetric<PenseroBackfillRunMetric>({
    metric: FilterToken.PenseroBackfillRun,
    orgId: sample.orgId,
    value: sample.daysAttempted,
    daysSucceeded: sample.daysSucceeded,
    daysFailed: sample.daysFailed,
    rowsWritten: sample.rowsWritten,
    artifactAssociationsWritten: sample.artifactAssociationsWritten,
    peopleUnbridged: sample.peopleUnbridged,
    matched: sample.outcomeCounts[DeliveryMatchOutcome.MATCHED],
    noCounterpart: sample.outcomeCounts[DeliveryMatchOutcome.NO_COUNTERPART],
    ambiguous: sample.outcomeCounts[DeliveryMatchOutcome.AMBIGUOUS],
    unmatchable: sample.outcomeCounts[DeliveryMatchOutcome.UNMATCHABLE],
    pendingReference:
      sample.outcomeCounts[DeliveryMatchOutcome.PENDING_REFERENCE],
  });
}

export function emitPenseroBackfillDayFailed(sample: {
  orgId: string;
  day: string;
}): void {
  emitTelemetryMetric<PenseroBackfillDayFailedMetric>({
    metric: FilterToken.PenseroBackfillDayFailed,
    orgId: sample.orgId,
    day: sample.day,
    count: 1,
  });
}

export function emitPenseroBackfillDegraded(sample: {
  orgId: string;
  reason: PenseroBackfillDegradedReason;
}): void {
  emitTelemetryMetric<PenseroBackfillDegradedMetric>({
    metric: FilterToken.PenseroBackfillDegraded,
    orgId: sample.orgId,
    reason: sample.reason,
    count: 1,
  });
}

export function degradedReasonForCompleteness(
  completeness: SegmentCompleteness
): PenseroBackfillDegradedReason | null {
  return completeness === SegmentCompleteness.TruncationSignalled
    ? PenseroBackfillDegradedReason.TruncationSignalled
    : null;
}
