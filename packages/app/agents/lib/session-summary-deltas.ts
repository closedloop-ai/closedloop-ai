import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { GROWTH_LABEL } from "@repo/app/insights/lib/dashboard-range";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";

const SESSION_RANGE_DAYS: Record<Exclude<DateRange, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "60d": 60,
  "90d": 90,
};

export type SessionSummaryDelta = {
  delta: number;
  deltaPolarity: MetricPolarity;
};

export type SessionSummaryDeltas = {
  label: string | null;
  pending?: boolean;
  deliveryCompared?: boolean;
  priorPeriodMeasured?: boolean;
  sessions?: SessionSummaryDelta;
  tokens?: SessionSummaryDelta;
  totalCost?: SessionSummaryDelta;
  prsShipped?: SessionSummaryDelta;
};

export function sessionPriorWindowLabel(
  dateRange: DateRange,
  comparisonV2Enabled = false
): string | null {
  if (dateRange === "all") {
    return null;
  }
  if (comparisonV2Enabled) {
    return GROWTH_LABEL[dateRange];
  }
  return priorDaysLabel(SESSION_RANGE_DAYS[dateRange]);
}

function priorDaysLabel(days: number): string {
  return days === 1 ? "vs. prior day" : `vs. prior ${days} days`;
}

export function shouldSuppressSessionComparison(
  read: SessionComparisonRead,
  honestLoadingEnabled = false
): boolean {
  if (
    read.isPending ||
    read.isLoading ||
    read.isError ||
    read.isPlaceholderData
  ) {
    return true;
  }
  return honestLoadingEnabled ? false : read.isFetching;
}

export function isSessionComparisonPending(
  read: SessionComparisonRead
): boolean {
  if (read.isError) {
    return false;
  }
  return (
    read.isPending ||
    read.isLoading ||
    read.isPlaceholderData ||
    read.isFetching
  );
}

export function buildSessionSummaryDeltas({
  dateRange,
  current,
  suppressed = false,
  pending = false,
  comparisonV2Enabled = false,
}: {
  dateRange: DateRange;
  current: AgentSessionUsageSummary | undefined;
  suppressed?: boolean;
  pending?: boolean;
  comparisonV2Enabled?: boolean;
}): SessionSummaryDeltas {
  const label = sessionPriorWindowLabel(dateRange, comparisonV2Enabled);
  const deliveryCompared = comparisonV2Enabled;
  const deltas = current?.comparison?.deltas;
  if (label === null) {
    return { deliveryCompared, label };
  }
  if (suppressed) {
    return pending
      ? { deliveryCompared, label, pending: true }
      : { deliveryCompared, label };
  }
  const result: SessionSummaryDeltas =
    current?.comparison === undefined
      ? { deliveryCompared, label }
      : { deliveryCompared, label, priorPeriodMeasured: true };
  if (!deltas) {
    return result;
  }
  assignDelta(
    result,
    "sessions",
    deltas.sessions,
    MetricPolarity.HigherIsBetter
  );
  assignDelta(result, "tokens", deltas.tokens, MetricPolarity.Neutral);
  assignDelta(
    result,
    "totalCost",
    deltas.totalCost,
    MetricPolarity.LowerIsBetter
  );
  if (comparisonV2Enabled) {
    assignDelta(
      result,
      "prsShipped",
      deltas.prsShipped,
      MetricPolarity.HigherIsBetter
    );
  }
  return result;
}

type SessionSummaryDeltaKey = {
  [K in keyof SessionSummaryDeltas]-?: SessionSummaryDeltas[K] extends
    | SessionSummaryDelta
    | undefined
    ? K
    : never;
}[keyof SessionSummaryDeltas];

function assignDelta(
  target: SessionSummaryDeltas,
  key: SessionSummaryDeltaKey,
  delta: number | undefined,
  deltaPolarity: MetricPolarity
): void {
  if (typeof delta !== "number") {
    return;
  }
  target[key] = { delta, deltaPolarity };
}

export type SessionComparisonRead = {
  isPending: boolean;
  isLoading: boolean;
  isError: boolean;
  isPlaceholderData: boolean;
  isFetching: boolean;
};
