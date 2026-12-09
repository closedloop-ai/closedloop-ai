import {
  hasPositiveCost,
  isSubstantiveSession,
} from "@repo/api/src/agent-session-filters";
import { isSubscriptionBillingMode } from "@repo/api/src/types/billing-mode";
import { formatCost } from "@repo/app/shared/lib/format-utils";
import { MAX_SESSION_ESTIMATED_COST_USD } from "@repo/cost/session-web-search-cost";

export const CostAvailability = {
  Available: "available",
  Subscription: "subscription",
  Unavailable: "unavailable",
  NoTokenUsage: "no_token_usage",
  NoUsage: "no_usage",
} as const;

export type CostAvailability =
  (typeof CostAvailability)[keyof typeof CostAvailability];

export function deriveCostAvailability(session: {
  estimatedCost: number | null;
  billingMode?: string | null;
  turns?: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolUseCount?: number;
  componentInvocationCount?: number;
  model?: string | null;
}): CostAvailability {
  if (!sessionDidMeasurableWork(session)) {
    return CostAvailability.NoUsage;
  }
  if (isSubscriptionBillingMode(session.billingMode)) {
    return CostAvailability.Subscription;
  }
  if (hasPositiveCost(session.estimatedCost)) {
    return CostAvailability.Available;
  }
  if (!hasRecordedTokenUsage(session)) {
    return CostAvailability.NoTokenUsage;
  }
  return CostAvailability.Unavailable;
}

export function formatCostLabel(
  availability: CostAvailability,
  estimatedCost: number | null
): string {
  return costLabelIsFigure(availability)
    ? formatCost(estimatedCost ?? undefined)
    : "—";
}

export function costLabelIsFigure(availability: CostAvailability): boolean {
  return COST_LABEL_IS_FIGURE[availability];
}

export function getCostTooltip(availability: CostAvailability): string | null {
  return COST_TOOLTIP[availability];
}

function sessionDidMeasurableWork(session: {
  estimatedCost: number | null;
  turns?: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolUseCount?: number;
  componentInvocationCount?: number;
}): boolean {
  if (hasPositiveCost(session.estimatedCost)) {
    return true;
  }
  return isSubstantiveSession({
    turns: session.turns,
    inputTokens: session.inputTokens,
    outputTokens: session.outputTokens,
    cacheReadTokens: session.cacheReadTokens,
    cacheWriteTokens: session.cacheWriteTokens,
    toolUseCount: session.toolUseCount,
    componentInvocationCount: session.componentInvocationCount,
  });
}

export function deriveSessionCostLabel(session: {
  estimatedCost: number | null;
  billingMode?: string | null;
  turns?: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolUseCount?: number;
  componentInvocationCount?: number;
  model?: string | null;
}): string {
  return formatCostLabel(
    deriveCostAvailability(session),
    session.estimatedCost
  );
}

const COST_TOOLTIP: Record<CostAvailability, string | null> = {
  [CostAvailability.Available]: null,
  [CostAvailability.Subscription]: "Billed through your subscription",
  [CostAvailability.Unavailable]: "No pricing data for this model",
  [CostAvailability.NoTokenUsage]: "No token usage recorded to price",
  [CostAvailability.NoUsage]: null,
};

function getConsumedTokenTotal(session: TokenCounters): number {
  return (
    (session.inputTokens ?? 0) +
    (session.outputTokens ?? 0) +
    (session.cacheReadTokens ?? 0) +
    (session.cacheWriteTokens ?? 0)
  );
}

type TokenCounters = {
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
};

export function hasRecordedTokenUsage(counters: TokenCounters): boolean {
  return getConsumedTokenTotal(counters) > 0;
}

const COST_LABEL_IS_FIGURE: Record<CostAvailability, boolean> = {
  [CostAvailability.Available]: true,
  [CostAvailability.Subscription]: true,
  [CostAvailability.Unavailable]: false,
  [CostAvailability.NoTokenUsage]: false,
  [CostAvailability.NoUsage]: false,
};

export function deriveReportedCost(
  reported: ReportedCostInputs
): ReportedCost | null {
  const estimatedCost = readReportedAmount(reported.estimatedCost);
  if (estimatedCost === null) {
    return null;
  }
  const deriveWithUnusableCountersAs = (probe: number) =>
    deriveCostAvailability({
      ...readReportedCounters(reported, probe),
      billingMode: reported.billingMode,
      estimatedCost,
      model: reported.model,
    });
  const availability = deriveWithUnusableCountersAs(0);
  return availability === deriveWithUnusableCountersAs(1)
    ? { availability, estimatedCost }
    : null;
}

type ReportedCostInputs = Readonly<{
  estimatedCost?: unknown;
  billingMode?: string | null;
  model?: string | null;
  turns?: unknown;
  inputTokens?: unknown;
  outputTokens?: unknown;
  cacheReadTokens?: unknown;
  cacheWriteTokens?: unknown;
  toolUseCount?: unknown;
  componentInvocationCount?: unknown;
}>;

type ReportedCost = Readonly<{
  availability: CostAvailability;
  estimatedCost: number;
}>;

function readReportedCounters(
  reported: ReportedCostInputs,
  unusableAs: number
) {
  const read = (value: unknown) => readReportedCount(value) ?? unusableAs;
  return {
    turns: read(reported.turns),
    inputTokens: read(reported.inputTokens),
    outputTokens: read(reported.outputTokens),
    cacheReadTokens: read(reported.cacheReadTokens),
    cacheWriteTokens: read(reported.cacheWriteTokens),
    toolUseCount: read(reported.toolUseCount),
    componentInvocationCount: read(reported.componentInvocationCount),
  };
}

function readReportedAmount(value: unknown): number | null {
  if (value === null || value === undefined) {
    return 0;
  }
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_SESSION_ESTIMATED_COST_USD
    ? value
    : null;
}

function readReportedCount(value: unknown): number | null {
  if (value === null || value === undefined) {
    return 0;
  }
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function claudeReportedCost(
  session: Readonly<{ authoritativeCostUsd?: number | null }>
): number | null {
  const reported = session.authoritativeCostUsd;
  return reported !== null &&
    reported !== undefined &&
    Number.isFinite(reported)
    ? reported
    : null;
}
