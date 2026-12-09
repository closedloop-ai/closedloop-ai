"use client";

import type { KpiStat } from "@repo/api/src/types/insights";
import { TOTAL_ESTIMATED_COST_COPY } from "@repo/api/src/types/total-estimated-cost-copy";
import { CostMetricCard } from "@repo/app/agents/components/sessions/cost-metric-card";
import { KpiDeltaPlaceholder } from "@repo/app/insights/components/kpi-delta-placeholder";
import { kpiNoComparisonReason } from "@repo/app/insights/lib/kpi-no-comparison-copy";
import { DASHBOARD_METRIC_CARD_CLASS_NAME } from "./dashboard-card";

export function OverviewCostKpiCard({
  kpi,
  hasDelta,
  deltaCapped,
  deltaLabel,
  sparkline,
  hidden,
}: {
  kpi: KpiStat | undefined;
  hasDelta: boolean;
  deltaCapped: boolean;
  deltaLabel: string;
  sparkline: number[] | undefined;
  hidden: boolean;
}) {
  const copy = {
    label: TOTAL_ESTIMATED_COST_COPY.label,
    info: TOTAL_ESTIMATED_COST_COPY.info,
  };
  return (
    <CostMetricCard
      className={DASHBOARD_METRIC_CARD_CLASS_NAME}
      cost={kpi?.value}
      delta={hasDelta ? (kpi?.deltaPct ?? undefined) : undefined}
      deltaCapped={deltaCapped}
      deltaLabel={hasDelta ? deltaLabel : undefined}
      deltaPlaceholder={
        hasDelta ? undefined : (
          <KpiDeltaPlaceholder
            reason={kpiNoComparisonReason(kpi?.deltaBasis)}
          />
        )
      }
      hideWhenUnavailable={hidden}
      info={copy.info}
      label={copy.label}
      sparkline={sparkline}
    />
  );
}
