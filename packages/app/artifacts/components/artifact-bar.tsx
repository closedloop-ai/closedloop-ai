"use client";

import { ArtifactSummaryBand } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-summary-band";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import type { ComponentProps } from "react";

export type ArtifactBarMetric = {
  key: string;
  label: string;
  value: ComponentProps<typeof MetricCard>["value"];
  info?: ComponentProps<typeof MetricCard>["info"];
  detail?: ComponentProps<typeof MetricCard>["detail"];
  sparkline?: ComponentProps<typeof MetricCard>["sparkline"];
  reserveLoadingTrend?: ComponentProps<
    typeof MetricCard
  >["reserveLoadingTrend"];
  unitLabel?: ComponentProps<typeof MetricCard>["unitLabel"];
  loading?: ComponentProps<typeof MetricCard>["loading"];
  muted?: ComponentProps<typeof MetricCard>["muted"];
};

export function ArtifactBar({
  metrics,
  visibleMetricKeys,
  inset = true,
  loading = false,
}: {
  metrics: readonly ArtifactBarMetric[];
  visibleMetricKeys: ReadonlySet<string>;
  loading?: boolean;
  inset?: boolean;
}) {
  const visibleMetrics = metrics.filter((metric) =>
    visibleMetricKeys.has(metric.key)
  );
  if (visibleMetrics.length === 0) {
    return null;
  }
  const track = (
    <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 md:snap-none">
      {visibleMetrics.map(({ key, ...metric }) => (
        <MetricCard
          {...metric}
          className="shrink-0 basis-[calc(100%_-_2.5rem)] snap-start md:min-w-44 md:flex-1 md:basis-auto"
          key={key}
          loading={metric.loading ?? (loading && metric.value == null)}
          sparklineWithoutDelta
        />
      ))}
    </div>
  );
  return inset ? <ArtifactSummaryBand>{track}</ArtifactSummaryBand> : track;
}
