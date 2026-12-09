// gardener-support: test and story data, not shipped

import {
  SPEND_OUTCOME_LABELS_WITH_RUNNING,
  SPEND_OUTCOME_ORDER_WITH_RUNNING,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import type {
  AgentsInsightsResponse,
  CategoryBucket,
  DeliveryInsightsResponse,
  TimeSeries,
} from "@repo/api/src/types/insights";
import { InsightsSection, KpiFormat } from "@repo/api/src/types/insights";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity";
import type { InsightsSectionData } from "./tile-content";

const SPEND_BY_OUTCOME_USD: Record<SpendOutcome, number> = {
  [SpendOutcome.Clean]: 412.4,
  [SpendOutcome.Errored]: 138.1,
  [SpendOutcome.Running]: 74.5,
  [SpendOutcome.Unknown]: 319.2,
};

export const spendByOutcomeFixture: CategoryBucket[] =
  SPEND_OUTCOME_ORDER_WITH_RUNNING.map((outcome) => ({
    key: outcome,
    label: SPEND_OUTCOME_LABELS_WITH_RUNNING[outcome],
    value: SPEND_BY_OUTCOME_USD[outcome],
  }));

export function makeTimeSeries(points: [string, number][]): TimeSeries {
  return {
    series: [{ key: "merged", label: "Merged" }],
    points: points.map(([date, value]) => ({
      date,
      values: { merged: value },
    })),
  };
}

export function makeDeliveryResponse(
  prTrend: TimeSeries
): DeliveryInsightsResponse {
  return {
    kpis: [
      {
        key: InsightsKpiKey.Merged,
        label: "Merged PRs",
        value: 0,
        format: KpiFormat.Number,
        sub: "pull requests",
        deltaPct: null,
      },
    ],
    charts: {
      prTrend,
      klocTrend: undefined,
      prByRepo: [],
      meanTimeToMerge: [],
      prByState: [],
      checkStatus: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  };
}

export function makeDeliverySections(
  points: [string, number][]
): InsightsSectionData {
  return {
    [InsightsSection.Delivery]: makeDeliveryResponse(makeTimeSeries(points)),
  };
}

export function makeRepoSections(
  prByRepo: CategoryBucket[]
): InsightsSectionData {
  const base = makeDeliveryResponse(makeTimeSeries([["2026-01-01", 28]]));
  return {
    [InsightsSection.Delivery]: {
      ...base,
      charts: { ...base.charts, prByRepo },
    },
  };
}

export function makeAgentsResponse(
  spendByOutcome?: CategoryBucket[]
): AgentsInsightsResponse {
  return {
    kpis: [
      {
        key: InsightsKpiKey.Tokens,
        label: "Input + output tokens",
        value: 4_820_000,
        format: KpiFormat.Number,
        sub: "tokens",
        deltaPct: 12,
      },
    ],
    charts: {
      modelUsageOverTime: { series: [], points: [] },
      modelBreakdown: [
        { key: "opus", label: "Claude Opus", value: 612.4 },
        { key: "sonnet", label: "Claude Sonnet", value: 238.1 },
        { key: "haiku", label: "Claude Haiku", value: 93.7 },
      ],
      ...(spendByOutcome ? { spendByOutcome } : {}),
    },
  };
}

export function makeAgentsSections(
  spendByOutcome?: CategoryBucket[]
): InsightsSectionData {
  return {
    [InsightsSection.Agents]: makeAgentsResponse(spendByOutcome),
  };
}
