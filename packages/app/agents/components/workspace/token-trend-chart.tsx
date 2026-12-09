"use client";

import type { ComponentVersion } from "@repo/api/src/types/agent-component";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { useMemo, useState } from "react";
import {
  groupByProvider,
  UsageGraphControls,
  UsageGrouping,
  UsageMetric,
  usageMetricPresentation,
  usageOtherSeriesLabel,
} from "../../../insights/components/overview/usage-graph-toggles";
import { useFeatureFlagEnabledOptional } from "../../../shared/feature-flags/use-feature-flag-enabled";
import { TOKEN_TREND_WINDOW_DISCLOSURE_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { useChartMaxSeries } from "../../../shared/lib/use-chart-max-series";
import { useAgentComponentTokenTrend } from "../../hooks/use-agent-component-token-trend";
import {
  buildTokenTrendSeries,
  buildVersionMarkers,
  type UsageSessionVersion,
} from "../../lib/token-trend-chart-data";
import { tokenTrendWindowReadout } from "../../lib/token-trend-window-readout";
import { resolveUsageSignal, UsageSignal } from "../../lib/usage-signal";

export function TokenTrendChart({
  slug,
  versions,
  usageSessions,
  sessions,
}: {
  slug: string;
  versions: readonly ComponentVersion[];
  usageSessions: readonly UsageSessionVersion[];
  sessions?: number | null;
}) {
  const { data, isLoading, isError, error } = useAgentComponentTokenTrend(slug);
  const [metric, setMetric] = useState<UsageMetric>(UsageMetric.Tokens);
  const [grouping, setGrouping] = useState<UsageGrouping>(UsageGrouping.Model);
  const presentation = usageMetricPresentation(metric);
  const maxSeries = useChartMaxSeries();
  const windowDisclosureEnabled = useFeatureFlagEnabledOptional(
    TOKEN_TREND_WINDOW_DISCLOSURE_FEATURE_FLAG_KEY
  );
  const windowNotice = useMemo(
    () =>
      windowDisclosureEnabled
        ? tokenTrendWindowReadout(data, Date.now())
        : null,
    [data, windowDisclosureEnabled]
  );

  const chart = useMemo(() => {
    const source = buildTokenTrendSeries(data, metric);
    return grouping === UsageGrouping.Provider
      ? groupByProvider(source)
      : source;
  }, [data, metric, grouping]);

  const emptyMessage =
    EMPTY_COPY[metric][resolveUsageSignal(sessions, usageSessions.length)];

  const markers = useMemo(
    () => buildVersionMarkers(versions, usageSessions, data),
    [versions, usageSessions, data]
  );

  if (isLoading) {
    return <Skeleton className="h-56 w-full" />;
  }

  if (isError) {
    return (
      <p className="text-destructive text-sm">
        Failed to load token trend
        {error instanceof Error ? `: ${error.message}` : ""}.
      </p>
    );
  }

  return (
    <div className="flex flex-col">
      <UsageGraphControls
        grouping={grouping}
        metric={metric}
        onGroupingChange={setGrouping}
        onMetricChange={setMetric}
      />
      <div className="h-56 w-full">
        <TimeSeriesAreaChart
          allowDecimals={presentation.allowDecimals}
          emptyMessage={emptyMessage}
          key={`${metric}-${grouping}`}
          markers={markers}
          maxSeries={maxSeries}
          otherSeriesLabel={usageOtherSeriesLabel(grouping)}
          points={chart.points}
          series={chart.series}
          valueFormatter={presentation.formatValue}
        />
      </div>
      {windowNotice ? (
        <p className="mt-2 text-muted-foreground text-sm">{windowNotice}</p>
      ) : null}
    </div>
  );
}

const EMPTY_COPY: Record<UsageMetric, Record<UsageSignal, string>> = {
  [UsageMetric.Cost]: {
    [UsageSignal.None]: "No usage recorded for this component yet",
    [UsageSignal.Present]: "No model cost attributed to these sessions yet",
    [UsageSignal.Unknown]: "Usage for this component isn't available here",
  },
  [UsageMetric.Tokens]: {
    [UsageSignal.None]: "No usage recorded for this component yet",
    [UsageSignal.Present]:
      "No model token usage attributed to these sessions yet",
    [UsageSignal.Unknown]: "Usage for this component isn't available here",
  },
};
