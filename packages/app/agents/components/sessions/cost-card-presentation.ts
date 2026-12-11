import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_COPY,
} from "@repo/api/src/types/total-estimated-cost-copy";
import { SESSIONS_COST_NO_COST_RECORDED_DETAIL } from "./cost-metric-card";

const COST_RECONCILIATION_RELATIVE_TOLERANCE = 1e-6;
const COST_RECONCILIATION_ABSOLUTE_TOLERANCE = 1e-6;

export function hasReportableCostSplit(
  usage: AgentSessionUsageSummary
): boolean {
  const metered = usage.meteredEstimatedCost;
  const unknown = usage.unknownEstimatedCost;
  if (!(isReportableCostValue(metered) && isReportableCostValue(unknown))) {
    return false;
  }
  const api = usage.apiEstimatedCost;
  if (!Number.isFinite(api)) {
    return false;
  }
  const drift = Math.abs(metered + unknown - api);
  const tolerance = Math.max(
    COST_RECONCILIATION_ABSOLUTE_TOLERANCE,
    Math.abs(api) * COST_RECONCILIATION_RELATIVE_TOLERANCE
  );
  return drift <= tolerance;
}

function isReportableCostValue(
  value: number | null | undefined
): value is number {
  return value != null && Number.isFinite(value) && value >= 0;
}

export const CostCardPresentationMode = {
  Breakdown: "breakdown",
  Total: "total",
} as const;
export type CostCardPresentationMode =
  (typeof CostCardPresentationMode)[keyof typeof CostCardPresentationMode];

export type CostCardPresentation = {
  mode: CostCardPresentationMode;
  cost: number | undefined;
  label: string;
  info: { what: string; how?: string };
};

function canReportCostBreakdown(
  usage: AgentSessionUsageSummary | undefined
): boolean {
  if (usage === undefined) {
    return true;
  }
  if (isCohortCostUnpriceable(usage)) {
    return false;
  }
  if (!hasReportableCostSplit(usage)) {
    return false;
  }
  const lanes = [
    usage.meteredEstimatedCost,
    usage.subscriptionEstimatedCost,
    usage.unknownEstimatedCost,
  ];
  if (!lanes.every(isReportableCostValue)) {
    return false;
  }
  const total = usage.totalEstimatedCost;
  if (!(typeof total === "number" && Number.isFinite(total) && total >= 0)) {
    return false;
  }
  const laneSum = lanes.reduce<number>((sum, lane) => sum + (lane ?? 0), 0);
  const tolerance = Math.max(
    COST_RECONCILIATION_ABSOLUTE_TOLERANCE,
    Math.abs(total) * COST_RECONCILIATION_RELATIVE_TOLERANCE
  );
  return Math.abs(laneSum - total) <= tolerance;
}

export function isCohortCostUnpriceable(
  usage: AgentSessionUsageSummary | undefined
): boolean {
  if (usage === undefined) {
    return false;
  }
  if (resolveTokenUsageEvidence(usage) === TokenUsageEvidence.Empty) {
    return false;
  }
  const costFigures = [
    usage.totalEstimatedCost,
    usage.apiEstimatedCost,
    usage.subscriptionEstimatedCost,
    usage.meteredEstimatedCost,
    usage.unknownEstimatedCost,
  ];
  if (!costFigures.every(isInterpretableCostFigure)) {
    return false;
  }
  return !costFigures.some(isNonZeroCostFigure);
}

const TokenUsageEvidence = {
  Measured: "measured",
  Empty: "empty",
  Uninterpretable: "uninterpretable",
} as const;
type TokenUsageEvidence =
  (typeof TokenUsageEvidence)[keyof typeof TokenUsageEvidence];

function resolveTokenUsageEvidence(
  usage: AgentSessionUsageSummary
): TokenUsageEvidence {
  const tokenTotals = [
    usage.totalInputTokens,
    usage.totalOutputTokens,
    usage.totalCacheReadTokens,
    usage.totalCacheWriteTokens,
  ];
  if (!tokenTotals.every(isInterpretableTokenTotal)) {
    return TokenUsageEvidence.Uninterpretable;
  }
  return tokenTotals.some((total) => total > 0)
    ? TokenUsageEvidence.Measured
    : TokenUsageEvidence.Empty;
}

function isInterpretableTokenTotal(
  value: number | null | undefined
): value is number {
  return value != null && Number.isFinite(value) && value >= 0;
}

function isInterpretableCostFigure(value: number | null | undefined): boolean {
  return value === undefined || isReportableCostValue(value);
}

function isNonZeroCostFigure(value: number | null | undefined): boolean {
  return value != null && Number.isFinite(value) && value !== 0;
}

export function resolveCostTileSlots({
  cardsLoading,
  costPresentation,
  costUnknownActive,
  errored,
  loadingDetail,
  localFallbackDetail,
  showingLocalFallback,
  usage,
}: {
  cardsLoading: boolean;
  costPresentation: ReturnType<typeof resolveCostCardPresentation>;
  costUnknownActive: boolean;
  errored: boolean;
  loadingDetail: string;
  localFallbackDetail: string;
  showingLocalFallback: boolean;
  usage: AgentSessionUsageSummary | undefined;
}): {
  cost: number | null | undefined;
  detail: string | undefined;
  dashed: boolean;
  settledEmpty: boolean;
} {
  const unpriceable =
    !(cardsLoading || errored) && isCohortCostUnpriceable(usage);
  const dashed = errored || costUnknownActive || unpriceable;
  const detail = costUnknownActive
    ? undefined
    : resolveCostCardDetail({
        loading: cardsLoading,
        loadingDetail,
        localFallbackDetail,
        errored,
        showingLocalFallback,
        unpriceable,
      });
  const cost = dashed ? null : costPresentation.cost;
  const settledEmpty = isSettledEmptyCost({
    cardsLoading,
    costUnknownActive,
    errored,
    usage,
  });
  return {
    cost,
    dashed: dashed || !isRenderableCost(cost),
    detail,
    settledEmpty,
  };
}

function isRenderableCost(cost: number | null | undefined): boolean {
  return cost != null && Number.isFinite(cost);
}

export function resolveCostCardDetail({
  loading,
  loadingDetail,
  localFallbackDetail,
  errored,
  showingLocalFallback,
  unpriceable,
}: {
  loading: boolean;
  loadingDetail: string;
  localFallbackDetail: string;
  errored: boolean;
  showingLocalFallback: boolean;
  unpriceable: boolean;
}): string | undefined {
  if (loading) {
    return loadingDetail;
  }
  if (errored) {
    return undefined;
  }
  const caption = unpriceable
    ? SESSIONS_COST_NO_COST_RECORDED_DETAIL
    : undefined;
  if (!showingLocalFallback) {
    return caption;
  }
  return caption === undefined
    ? localFallbackDetail
    : `${localFallbackDetail} · ${caption}`;
}

export function isSettledEmptyCost({
  cardsLoading,
  costUnknownActive,
  errored,
  usage,
}: {
  cardsLoading: boolean;
  costUnknownActive: boolean;
  errored: boolean;
  usage: AgentSessionUsageSummary | undefined;
}): boolean {
  return (
    !(cardsLoading || errored) &&
    isCohortCostUnpriceable(usage) &&
    !costUnknownActive
  );
}

export function resolveCostCardPresentation(
  usage: AgentSessionUsageSummary | undefined
): CostCardPresentation {
  return {
    mode: canReportCostBreakdown(usage)
      ? CostCardPresentationMode.Breakdown
      : CostCardPresentationMode.Total,
    cost: usage?.totalEstimatedCost,
    label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
    info: TOTAL_ESTIMATED_COST_COPY.info,
  };
}
