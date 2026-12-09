"use client";

import { NO_COMPARISON_CHIP_LABEL } from "@repo/app/insights/components/kpi-delta-placeholder";
import type {
  MetricDeltaTreatment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import type { ReactNode } from "react";
import type { SessionSummaryDeltas } from "../../lib/session-summary-deltas";
import { CostCardPresentationMode } from "./cost-card-presentation";

export const SUMMARY_COMPARISON_PENDING_LABEL = "Comparison loading";

export type SessionsDeltaSlotProps =
  | {
      delta: number;
      deltaPolarity: MetricPolarity;
      deltaLabel: string;
      deltaTreatment: MetricDeltaTreatment;
    }
  | {
      delta?: undefined;
      deltaPolarity?: undefined;
      deltaLabel?: undefined;
      deltaTreatment: MetricDeltaTreatment;
    };

export type SessionsDeltaKey =
  | "totalCost"
  | "prsShipped"
  | "sessions"
  | "tokens";

export function deltaSlotProps(
  deltas: SessionSummaryDeltas | undefined,
  key: SessionsDeltaKey,
  treatment: MetricDeltaTreatment
): SessionsDeltaSlotProps {
  const entry = deltas?.[key];
  if (!(deltas?.label && entry)) {
    return { deltaTreatment: treatment };
  }
  return {
    delta: entry.delta,
    deltaLabel: deltas.label,
    deltaPolarity: entry.deltaPolarity,
    deltaTreatment: treatment,
  };
}

export function resolveComparableDeltas(
  deltas: SessionSummaryDeltas | undefined,
  state: {
    cardsLoading: boolean;
    errored: boolean;
    showingLocalFallback: boolean;
  }
): SessionSummaryDeltas | undefined {
  if (state.cardsLoading || state.errored || state.showingLocalFallback) {
    return undefined;
  }
  return deltas;
}

export const SUMMARY_NO_PRIOR_PERIOD = (
  <span className="text-muted-foreground text-xs">No prior period</span>
);

export const SUMMARY_COMPARISON_DECLINED = (
  <span className="text-muted-foreground text-xs">
    {NO_COMPARISON_CHIP_LABEL}
  </span>
);

const COMPARISON_SHIMMER_CLASS = "h-5 w-24 rounded";

export const SUMMARY_COMPARISON_SHELL_SHIMMER = (
  <Skeleton className={COMPARISON_SHIMMER_CLASS} />
);

export const SUMMARY_COMPARISON_PENDING = (
  <span className="flex min-w-0 items-center" role="status">
    <span className="sr-only">{SUMMARY_COMPARISON_PENDING_LABEL}</span>
    <Skeleton aria-hidden className={COMPARISON_SHIMMER_CLASS} />
  </span>
);

export function honestSummaryDeltaPlaceholder(
  deltas: SessionSummaryDeltas | undefined
): ReactNode {
  if (!deltas) {
    return undefined;
  }
  if (deltas.pending) {
    return SUMMARY_COMPARISON_PENDING;
  }
  if (deltas.priorPeriodMeasured) {
    return SUMMARY_COMPARISON_DECLINED;
  }
  return SUMMARY_NO_PRIOR_PERIOD;
}

export function shippedSummaryDeltaPlaceholder(
  deltas: SessionSummaryDeltas | undefined
): ReactNode {
  return deltas ? SUMMARY_NO_PRIOR_PERIOD : undefined;
}

export function deliveryComparableDeltas(
  deltas: SessionSummaryDeltas | undefined
): SessionSummaryDeltas | undefined {
  return deltas?.deliveryCompared ? deltas : undefined;
}

const COST_DELTA_KEY_BY_MODE: Record<
  CostCardPresentationMode,
  SessionsDeltaKey
> = {
  [CostCardPresentationMode.Breakdown]: "totalCost",
  [CostCardPresentationMode.Total]: "totalCost",
};

export function costDeltaKey(
  presentation: Readonly<{ mode: CostCardPresentationMode }>
): SessionsDeltaKey {
  return COST_DELTA_KEY_BY_MODE[presentation.mode];
}
