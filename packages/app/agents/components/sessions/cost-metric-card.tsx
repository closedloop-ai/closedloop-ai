"use client";

import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_COPY,
  TOTAL_ESTIMATED_COST_LABEL,
} from "@repo/api/src/types/total-estimated-cost-copy";
import {
  InsightsKpiKey,
  KPI_METRIC_POLARITY,
} from "@repo/app/insights/lib/kpi-polarity";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { formatCurrencyTileValue } from "@repo/app/shared/lib/format-utils";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { MetricDeltaTreatment } from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { ReactNode } from "react";

export const COST_METRIC_CARD_LABEL = TOTAL_ESTIMATED_COST_ALIAS_LABEL;

export type CostMetricCardProps = {
  cost: number | null | undefined;
  label?: string;
  info?: { what: string; how?: string };
  detail?: ReactNode;
  lanes?: ReactNode;
  delta?: number;
  deltaCapped?: boolean;
  deltaLabel?: ReactNode;
  sparkline?: Array<number | null | undefined>;
  deltaPlaceholder?: ReactNode;
  deltaTreatment?: MetricDeltaTreatment;
  trend?: ReactNode;
  className?: string;
  loading?: boolean;
  hideWhenUnavailable?: boolean;
};

export function CostMetricCard({
  cost,
  label = COST_METRIC_CARD_LABEL,
  info = TOTAL_ESTIMATED_COST_COPY.info,
  detail,
  lanes,
  delta,
  deltaCapped,
  deltaLabel,
  sparkline,
  deltaPlaceholder,
  deltaTreatment: deltaTreatmentProp,
  trend,
  className,
  loading = false,
  hideWhenUnavailable = false,
}: Readonly<CostMetricCardProps>) {
  const surfaceDeltaTreatment = useMetricDeltaTreatment();
  const deltaTreatment = deltaTreatmentProp ?? surfaceDeltaTreatment;
  const value = formatCurrencyTileValue(cost);
  const valueUnavailable = cost == null || !Number.isFinite(cost);

  if (delta === undefined) {
    return (
      <MetricCard
        className={className}
        deltaPlaceholder={deltaPlaceholder}
        detail={detail}
        hideWhenUnavailable={hideWhenUnavailable}
        info={info}
        label={label}
        lanes={lanes}
        loading={loading}
        trend={trend}
        value={value}
        valueUnavailable={valueUnavailable}
        valueUnavailableLabel={value}
      />
    );
  }

  return (
    <MetricCard
      className={className}
      delta={delta}
      deltaCapped={deltaCapped}
      deltaLabel={deltaLabel}
      deltaPolarity={KPI_METRIC_POLARITY[InsightsKpiKey.Cost]}
      deltaTreatment={deltaTreatment}
      detail={detail}
      hideWhenUnavailable={hideWhenUnavailable}
      info={info}
      label={label}
      lanes={lanes}
      loading={loading}
      sparkline={sparkline}
      trend={trend}
      value={value}
      valueUnavailable={valueUnavailable}
      valueUnavailableLabel={value}
    />
  );
}

export const SESSIONS_COST_BREAKDOWN_DISCLOSURE_LABEL =
  TOTAL_ESTIMATED_COST_LABEL;

export const SESSIONS_COST_NO_COST_RECORDED_DETAIL = "No cost recorded";
