"use client";

import {
  BRANCH_METRIC_DICTIONARY,
  type BranchListMetricBundle,
  type BranchListMetricValue,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  type BranchMetricId,
  type BranchMetricResult,
  BranchMetricUnit,
} from "@repo/api/src/types/branch-metrics";
import { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { KpiDeltaPlaceholder } from "@repo/app/insights/components/kpi-delta-placeholder";
import { GatedMetricIndicatorVariant } from "@repo/app/shared/components/gated-metric-indicator";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import {
  METRIC_CARD_NO_DATA_LABEL,
  MetricCard,
} from "@repo/design-system/components/ui/primitives/metric-card";
import type { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { ReactNode } from "react";
import { describeMissingBranchComparison } from "../lib/branch-list-comparison-copy";
import { formatBranchListPerDollar } from "../lib/branches-list-per-dollar";
import { useBranchMetricLabels } from "../lib/use-branch-metric-labels";
import { ConnectGitHubIndicator } from "./connect-github-indicator";

export type CardSpec = {
  id: BranchMetricId;
  select: (bundle: BranchListMetricBundle) => BranchListMetricValue;
  polarity: MetricPolarity;
  info: { what: string; how: string };
  caption: string;
  label?: string;
  formatValue?: (value: number) => string;
  gitHubTruth?: boolean;
  neverHidden?: boolean;
};

export function CanonicalMetricCard({
  card,
  cardClassName,
  metrics,
  isError,
  hidden,
  githubConnect,
}: {
  card: CardSpec;
  githubConnect?: GitHubConnectTarget;
  cardClassName: string;
  metrics: BranchListMetricBundle | undefined;
  isError: boolean;
  hidden: boolean;
}) {
  const deltaTreatment = useMetricDeltaTreatment();
  const branchMetricLabel = useBranchMetricLabels();
  const definition = BRANCH_METRIC_DICTIONARY[card.id];
  const label = card.label ?? branchMetricLabel(card.id);
  if (isError || !metrics) {
    return (
      <MetricCard
        className={cardClassName}
        detail={BRANCH_METRIC_UNAVAILABLE_DETAIL}
        info={card.info}
        label={label}
        muted
        value={KPI_NO_VALUE}
      />
    );
  }
  const metric = card.select(metrics);
  const current = metric.current;
  if (
    githubConnect &&
    !hidden &&
    card.gitHubTruth === true &&
    !hasNumericValue(current) &&
    current.state === BranchMetricAvailability.Unavailable
  ) {
    return renderGitHubAskCard({
      cardClassName,
      githubConnect,
      info: metricInfo(card),
      label,
    });
  }
  if (!hasNumericValue(current)) {
    const absent = absentValuePresentation(card, current.state, hidden);
    return (
      <MetricCard
        className={cardClassName}
        detail={availabilityDetail(current.state)}
        hideWhenUnavailable={hidden}
        info={metricInfo(card)}
        label={label}
        muted={absent.muted}
        value={absent.value}
        valueUnavailable={absent.valueUnavailable}
        valueUnavailableLabel={absent.valueUnavailableLabel}
      />
    );
  }
  const delta = comparisonDelta(metric);
  const detail = card.caption;
  const info = metricInfo(card, current);
  const value = `${
    card.formatValue
      ? card.formatValue(current.value)
      : formatMetric(current.value, definition.unit)
  }${current.state === BranchMetricAvailability.Partial ? "*" : ""}`;
  const placeholder = comparisonPlaceholder(metric, metrics.label);
  if (delta === undefined) {
    return (
      <MetricCard
        className={cardClassName}
        deltaPlaceholder={placeholder}
        detail={detail}
        info={info}
        label={label}
        sparkline={metric.series}
        sparklineWithoutDelta
        value={value}
      />
    );
  }
  return (
    <MetricCard
      className={cardClassName}
      delta={delta}
      deltaLabel={metrics.label}
      deltaPolarity={card.polarity}
      deltaTreatment={deltaTreatment}
      detail={detail}
      info={info}
      label={label}
      sparkline={metric.series}
      value={value}
    />
  );
}

export function hasNumericValue(
  result: BranchMetricResult<number>
): result is Extract<BranchMetricResult<number>, { value: number }> {
  return (
    result.state === BranchMetricAvailability.Complete ||
    result.state === BranchMetricAvailability.Partial
  );
}

function unavailableValue(state: BranchMetricAvailability): string | null {
  if (state === BranchMetricAvailability.NotApplicable) {
    return "N/A";
  }
  if (state === BranchMetricAvailability.Unavailable) {
    return KPI_NO_VALUE;
  }
  return null;
}

function absentValuePresentation(
  card: CardSpec,
  state: BranchMetricAvailability,
  hidden: boolean
): {
  muted: boolean;
  value: string | null;
  valueUnavailable: boolean;
  valueUnavailableLabel: string;
} {
  const exempt = card.neverHidden === true;
  return {
    muted:
      !(hidden || exempt) && state === BranchMetricAvailability.Unavailable,
    value: exempt ? null : unavailableValue(state),
    valueUnavailable: hidden || exempt,
    valueUnavailableLabel:
      state === BranchMetricAvailability.NotApplicable
        ? "N/A"
        : METRIC_CARD_NO_DATA_LABEL,
  };
}

export function comparisonDelta(
  metric: BranchListMetricValue
): number | undefined {
  const value = metric.comparison?.deltaPct?.value;
  return typeof value === "number" ? value : undefined;
}

function renderGitHubAskCard({
  cardClassName,
  githubConnect,
  info,
  label,
}: {
  cardClassName: string;
  githubConnect: GitHubConnectTarget;
  info: ReturnType<typeof metricInfo>;
  label: string;
}) {
  return (
    <MetricCard
      className={cardClassName}
      detail={
        <ConnectGitHubIndicator
          connect={githubConnect}
          variant={GatedMetricIndicatorVariant.Card}
          withSupportingCopy
        />
      }
      info={info}
      label={label}
      value={null}
    />
  );
}

function availabilityDetail(state: BranchMetricAvailability): string {
  if (state === BranchMetricAvailability.NotApplicable) {
    return "N/A";
  }
  if (state === BranchMetricAvailability.NoData) {
    return "No data";
  }
  return BRANCH_METRIC_UNAVAILABLE_DETAIL;
}

function metricInfo(
  card: CardSpec,
  current?: BranchMetricResult<number>
): CardSpec["info"] {
  if (current?.state === BranchMetricAvailability.Partial) {
    return { ...card.info, how: `${card.info.how} ${current.disclosure}` };
  }
  return card.info;
}

export function comparisonPlaceholder(
  metric: BranchListMetricValue,
  label: BranchMetricComparisonLabel
): ReactNode | undefined {
  const comparison = metric.comparison;
  if (comparison) {
    return (
      <KpiDeltaPlaceholder
        reason={describeMissingBranchComparison({
          state:
            comparison.deltaPct?.state ?? BranchMetricAvailability.Unavailable,
          label: comparison.label,
        })}
      />
    );
  }
  if (label === BranchMetricComparisonLabel.AllTime) {
    return;
  }
  return (
    <KpiDeltaPlaceholder
      reason={describeMissingBranchComparison({
        state: BranchMetricAvailability.Unavailable,
        label,
      })}
    />
  );
}

const METRIC_LOCALE = "en-US";

function formatMetric(value: number, unit: BranchMetricUnit): string {
  if (unit === BranchMetricUnit.Usd) {
    return new Intl.NumberFormat(METRIC_LOCALE, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 2,
    }).format(value);
  }
  if (unit === BranchMetricUnit.Percentage) {
    return `${round(value, 1)}%`;
  }
  if (unit === BranchMetricUnit.LinesPerDollar) {
    return formatBranchListPerDollar(value, NumeratorProvider.Loc);
  }
  if (unit === BranchMetricUnit.Lines) {
    return `${Math.round(value).toLocaleString(METRIC_LOCALE)} LOC`;
  }
  return Math.round(value).toLocaleString(METRIC_LOCALE);
}

function round(value: number, digits: number): string {
  return new Intl.NumberFormat(METRIC_LOCALE, {
    maximumFractionDigits: digits,
  }).format(value);
}

export const BRANCH_METRIC_UNAVAILABLE_DETAIL = "Unavailable";
