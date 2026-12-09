import type { TimeSeries } from "@repo/api/src/types/insights";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { SectionHeader } from "./section-header";

export function FrustrationTrendChart({
  series,
}: {
  series: TimeSeries | undefined;
}) {
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        description="Mean session frustration · 0 = calm, 100 = population peak"
        title="Frustration Over Time"
      />
      <div className="min-h-0 flex-1">
        {series ? (
          <TimeSeriesAreaChart
            colorOffset={1}
            emptyMessage="No frustration data in range yet"
            points={series.points}
            series={series.series}
          />
        ) : (
          <Skeleton className="h-full w-full" />
        )}
      </div>
    </div>
  );
}
