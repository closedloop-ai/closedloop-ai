import { MAX_DELTA_PCT } from "@closedloop-ai/loops-api/insights";
import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_LABEL,
} from "@repo/api/src/types/total-estimated-cost-copy";
import {
  SummaryCardRow,
  summaryCardClass,
} from "@repo/app/shared/components/summary-card-row";
import { WithUnifiedDeltaPill } from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import type { Meta, StoryObj } from "@storybook/react";
import {
  COST_METRIC_CARD_LABEL,
  CostMetricCard,
  SESSIONS_COST_NO_COST_RECORDED_DETAIL,
} from "./cost-metric-card";

const meta = {
  title: "Composites v1.0/Insights/Cost Metric Card",
  component: CostMetricCard,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-full max-w-xs">
        <Story />
      </div>
    ),
  ],
  args: {
    cost: 9061,
  },
} satisfies Meta<typeof CostMetricCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const GenuineZero: Story = {
  args: { cost: 0 },
};

export const Unavailable: Story = {
  args: { cost: null },
};

export const UnavailableNonFinite: Story = {
  args: { cost: Number.NaN },
};

export const Loading: Story = {
  args: { loading: true },
};

export const SessionsAliasLabel: Story = {
  args: { label: TOTAL_ESTIMATED_COST_ALIAS_LABEL },
};

export const WithNoCostRecordedDetail: Story = {
  args: {
    cost: null,
    detail: SESSIONS_COST_NO_COST_RECORDED_DETAIL,
    label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  },
};

export const RisingCostIsRegression: Story = {
  args: { delta: 38, deltaLabel: "QoQ" },
};

export const FallingCostIsImprovement: Story = {
  args: { delta: -38, deltaLabel: "QoQ" },
};

export const FlatDelta: Story = {
  args: { delta: 0, deltaLabel: "QoQ" },
  decorators: [
    (Story) => (
      <WithUnifiedDeltaPill>
        <Story />
      </WithUnifiedDeltaPill>
    ),
  ],
};

export const DeltaToneMatrix: Story = {
  tags: ["!manifest"],
  render: () => (
    <WithUnifiedDeltaPill>
      <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
        <CostMetricCard cost={9061} delta={38} deltaLabel="QoQ" />
        <CostMetricCard cost={9061} delta={0} deltaLabel="QoQ" />
        <CostMetricCard cost={9061} delta={-38} deltaLabel="QoQ" />
      </div>
    </WithUnifiedDeltaPill>
  ),
};

export const LegacyDeltaToneMatrix: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
      <CostMetricCard cost={9061} delta={38} deltaLabel="QoQ" />
      <CostMetricCard cost={9061} delta={0} deltaLabel="QoQ" />
      <CostMetricCard cost={9061} delta={-38} deltaLabel="QoQ" />
    </div>
  ),
};

export const CappedDelta: Story = {
  args: {
    delta: MAX_DELTA_PCT,
    deltaCapped: true,
    deltaLabel: "QoQ",
  },
};

export const NoPriorPeriod: Story = {
  args: { deltaPlaceholder: "No prior period" },
};

export const WithSparkline: Story = {
  args: {
    delta: -12,
    deltaLabel: "QoQ",
    sparkline: [12_400, 11_900, 12_100, 10_800, 9900, 9400, 9061],
  },
};

export const LongLabelSharedBaseline: Story = {
  render: () => (
    <SummaryCardRow>
      <CostMetricCard
        className={summaryCardClass()}
        cost={9061}
        label={TOTAL_ESTIMATED_COST_LABEL}
      />
      <CostMetricCard
        className={summaryCardClass()}
        cost={412}
        label={COST_METRIC_CARD_LABEL}
      />
    </SummaryCardRow>
  ),
};
