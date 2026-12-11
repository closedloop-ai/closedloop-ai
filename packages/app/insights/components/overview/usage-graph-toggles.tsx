"use client";

import type { TimeSeries } from "@repo/api/src/types/insights";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { BoxIcon, DollarSignIcon, HashIcon, LayersIcon } from "lucide-react";
import { metricAllowsFractions, metricValueFormatter } from "../../lib/format";
import { providerOf } from "../../lib/model-provider";

export const UsageGrouping = {
  Model: "model",
  Provider: "provider",
} as const;
export type UsageGrouping = (typeof UsageGrouping)[keyof typeof UsageGrouping];

export const UsageMetric = {
  Cost: "cost",
  Tokens: "tokens",
} as const;
export type UsageMetric = (typeof UsageMetric)[keyof typeof UsageMetric];

const GROUPINGS: {
  key: UsageGrouping;
  label: string;
  Icon: typeof LayersIcon;
}[] = [
  { key: UsageGrouping.Model, label: "By model", Icon: LayersIcon },
  { key: UsageGrouping.Provider, label: "By provider", Icon: BoxIcon },
];

const METRIC_PRESENTATION: Record<
  UsageMetric,
  {
    label: string;
    Icon: typeof LayersIcon;
    formatValue: (value: number) => string;
    allowDecimals: boolean;
  }
> = {
  [UsageMetric.Cost]: {
    label: "Cost",
    Icon: DollarSignIcon,
    formatValue: metricValueFormatter("cost"),
    allowDecimals: metricAllowsFractions("cost"),
  },
  [UsageMetric.Tokens]: {
    label: "Tokens",
    Icon: HashIcon,
    formatValue: metricValueFormatter("tokens"),
    allowDecimals: metricAllowsFractions("tokens"),
  },
};

const ONE_LABEL_PER_METRIC_TOGGLE_LABELS: Record<UsageMetric, string> = {
  [UsageMetric.Cost]: TOTAL_ESTIMATED_COST_LABEL,
  [UsageMetric.Tokens]: TOTAL_TOKENS_LABEL,
};

const METRICS: UsageMetric[] = [UsageMetric.Cost, UsageMetric.Tokens];

export function usageMetricPresentation(metric: UsageMetric) {
  return METRIC_PRESENTATION[metric];
}

export function groupByProvider(series: TimeSeries): TimeSeries {
  const providers: string[] = [];
  for (const s of series.series) {
    const provider = providerOf(s.key);
    if (!providers.includes(provider)) {
      providers.push(provider);
    }
  }
  return {
    series: providers.map((provider) => ({ key: provider, label: provider })),
    points: series.points.map((point) => {
      const values: Record<string, number> = {};
      for (const [modelKey, value] of Object.entries(point.values)) {
        const provider = providerOf(modelKey);
        values[provider] = (values[provider] ?? 0) + (value ?? 0);
      }
      return { date: point.date, values };
    }),
  };
}

export function UsageGraphControls({
  metric,
  onMetricChange,
  grouping,
  onGroupingChange,
}: {
  metric: UsageMetric;
  onMetricChange: (metric: UsageMetric) => void;
  grouping: UsageGrouping;
  onGroupingChange: (grouping: UsageGrouping) => void;
}) {
  const metricToggleLabels = ONE_LABEL_PER_METRIC_TOGGLE_LABELS;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
      <ToggleGroup
        aria-label="Metric"
        onValueChange={(next) => {
          if (next) {
            onMetricChange(next as UsageMetric);
          }
        }}
        type="single"
        value={metric}
        variant="outline"
      >
        {METRICS.map((key) => {
          const { Icon } = METRIC_PRESENTATION[key];
          const label = metricToggleLabels[key];
          return (
            <ToggleGroupItem aria-label={label} key={key} value={key}>
              <Icon className="size-3.5" />
              {label}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      <ToggleGroup
        aria-label="Grouping"
        onValueChange={(next) => {
          if (next) {
            onGroupingChange(next as UsageGrouping);
          }
        }}
        type="single"
        value={grouping}
        variant="outline"
      >
        {GROUPINGS.map(({ key, label, Icon }) => (
          <ToggleGroupItem aria-label={label} key={key} value={key}>
            <Icon className="size-3.5" />
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

export function usageOtherSeriesLabel(grouping: UsageGrouping): string {
  return grouping === UsageGrouping.Provider
    ? "Remaining providers"
    : "Other models";
}
