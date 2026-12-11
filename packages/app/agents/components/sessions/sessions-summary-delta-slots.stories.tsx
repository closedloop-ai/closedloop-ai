import { formatDeltaPct } from "@closedloop-ai/loops-api/insights";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import {
  KpiDeltaPlaceholder,
  NO_COMPARISON_CHIP_LABEL,
} from "@repo/app/insights/components/kpi-delta-placeholder";
import {
  SummaryCardRow,
  summaryCardClass,
} from "@repo/app/shared/components/summary-card-row";
import { WithUnifiedDeltaPill } from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { formatCurrencyTileValue } from "@repo/app/shared/lib/format-utils";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import {
  DeltaSentiment,
  deltaPillClass,
  deltaPillGeometryClass,
  deltaSentiment,
  MetricDeltaTreatment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import type { SessionSummaryDeltas } from "../../lib/session-summary-deltas";
import { resolveCostCardPresentation } from "./cost-card-presentation";
import {
  createAgentSessionUsageSummaryFixture,
  createSessionSummaryDeltasFixture,
} from "./session-list-fixtures";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
} from "./sessions-summary-card-labels";
import {
  costDeltaKey,
  deliveryComparableDeltas,
  deltaSlotProps,
  honestSummaryDeltaPlaceholder,
  resolveComparableDeltas,
  type SessionsDeltaKey,
  shippedSummaryDeltaPlaceholder,
} from "./sessions-summary-delta-slots";

const TOTAL_COST_DELTA = {
  delta: -12,
  deltaPolarity: MetricPolarity.LowerIsBetter,
} as const;

const BOUNDED_DELTAS: SessionSummaryDeltas = {
  label: "vs. prior 30 days",
  totalCost: TOTAL_COST_DELTA,
  sessions: { delta: 24, deltaPolarity: MetricPolarity.HigherIsBetter },
  tokens: { delta: 61, deltaPolarity: MetricPolarity.Neutral },
};

const RISING_SPEND_DELTAS: SessionSummaryDeltas = {
  ...BOUNDED_DELTAS,
  totalCost: { delta: 18, deltaPolarity: MetricPolarity.LowerIsBetter },
};

const BREAKDOWN_BASIS_USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  {
    totalEstimatedCost: 16_867,
    subscriptionEstimatedCost: 42,
    apiEstimatedCost: 16_825,
    meteredEstimatedCost: 42,
    unknownEstimatedCost: 16_783,
  }
);

const COLLAPSED_BASIS_USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  {
    totalEstimatedCost: 16_867,
    subscriptionEstimatedCost: 42,
    apiEstimatedCost: 16_825,
    meteredEstimatedCost: 42,
    unknownEstimatedCost: undefined,
  }
);

const BREAKDOWN_COST_PRESENTATION = resolveCostCardPresentation(
  BREAKDOWN_BASIS_USAGE
);

const COLLAPSED_COST_PRESENTATION = resolveCostCardPresentation(
  COLLAPSED_BASIS_USAGE
);

const IN_RANGE_DETAIL = "in the active filter set";

const meta = {
  title: "Composites v1.0/Sessions/Sessions Summary Delta Slots",
  component: SessionsDeltaSlotCard,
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
    deltaKey: "sessions",
    deltas: BOUNDED_DELTAS,
    detail: IN_RANGE_DETAIL,
    label: SESSIONS_METRIC_CARD_LABEL,
    value: "1,284",
  },
  argTypes: {
    deltaKey: {
      control: { type: "select" },
      options: ["sessions", "totalCost", "prsShipped", "tokens"],
    },
  },
} satisfies Meta<typeof SessionsDeltaSlotCard>;

export default meta;

type Story = StoryObj<typeof meta>;

const DELTA_CHIP_TEST_ID = "metric-delta-chip";

const KPI_DELTA_PLACEHOLDER_TEST_ID = "kpi-delta-placeholder";

const IMPROVEMENT_TONE = deltaPillClass(
  DeltaSentiment.Improvement,
  MetricDeltaTreatment.UnifiedPill
);
const NEUTRAL_TONE = deltaPillClass(
  DeltaSentiment.Neutral,
  MetricDeltaTreatment.UnifiedPill
);
const REGRESSION_TONE = deltaPillClass(
  DeltaSentiment.Regression,
  MetricDeltaTreatment.UnifiedPill
);

const NO_PRIOR_PERIOD_COPY = "No prior period";

const DECLINED_COPY = "No comparison";

export const GradedRise: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByTestId(DELTA_CHIP_TEST_ID);
    await expect(chip).toBeVisible();
    for (const className of unifiedPillClassNames(IMPROVEMENT_TONE)) {
      await expect(chip).toHaveClass(className);
    }
  },
};

export const NeutralMovement: Story = {
  args: {
    deltaKey: "tokens",
    label: TOTAL_TOKENS_METRIC_CARD_LABEL,
    value: "1.26B",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByTestId(DELTA_CHIP_TEST_ID);
    await expect(chip).toBeVisible();
    for (const className of unifiedPillClassNames(NEUTRAL_TONE)) {
      await expect(chip).toHaveClass(className);
    }
  },
};

export const SpendRiseReadsAsWorse: Story = {
  args: {
    deltaKey: "totalCost",
    deltas: RISING_SPEND_DELTAS,
    label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
    value: "$16,825",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = canvas.getByTestId(DELTA_CHIP_TEST_ID);
    for (const className of unifiedPillClassNames(REGRESSION_TONE)) {
      await expect(chip).toHaveClass(className);
    }
  },
};

export const AllTimeHasNoPriorPeriod: Story = {
  args: { deltas: { ...BOUNDED_DELTAS, label: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByTestId(DELTA_CHIP_TEST_ID)
    ).not.toBeInTheDocument();
    await expect(canvas.getByText(NO_PRIOR_PERIOD_COPY)).toBeVisible();
  },
};

export const NoEntryForThisCard: Story = {
  args: { deltas: { label: BOUNDED_DELTAS.label } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(NO_PRIOR_PERIOD_COPY)).toBeVisible();
  },
};

export const ComparisonDeclined: Story = {
  args: {
    deltas: { label: BOUNDED_DELTAS.label, priorPeriodMeasured: true },
    honestLoadingEnabled: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(DECLINED_COPY)).toBeVisible();
    await expect(
      canvas.queryByText(NO_PRIOR_PERIOD_COPY)
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByTestId(DELTA_CHIP_TEST_ID)
    ).not.toBeInTheDocument();
  },
};

export const ComparisonDeclinedFlagOff: Story = {
  args: { deltas: { label: BOUNDED_DELTAS.label, priorPeriodMeasured: true } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(NO_PRIOR_PERIOD_COPY)).toBeVisible();
    await expect(canvas.queryByText(DECLINED_COPY)).not.toBeInTheDocument();
  },
};

export const SuppressedOnLocalFallback: Story = {
  args: { showingLocalFallback: true, value: "412" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByTestId(DELTA_CHIP_TEST_ID)
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByText(NO_PRIOR_PERIOD_COPY)
    ).not.toBeInTheDocument();
  },
};

export const SuppressedOnFailedRead: Story = {
  args: { errored: true, value: null },
};

export const CostBasisPair: Story = {
  tags: ["!manifest"],
  render: () => (
    <SummaryCardRow>
      {[BREAKDOWN_COST_PRESENTATION, COLLAPSED_COST_PRESENTATION].map(
        (presentation) => (
          <SessionsDeltaSlotCard
            cardClassName={summaryCardClass()}
            deltaKey={costDeltaKey(presentation)}
            deltas={BOUNDED_DELTAS}
            detail={presentation.info.what}
            key={presentation.label}
            label={presentation.label}
            value={formatCurrencyTileValue(presentation.cost)}
          />
        )
      )}
    </SummaryCardRow>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toHaveLength(2);

    const chips = canvas.getAllByTestId(DELTA_CHIP_TEST_ID);
    expect(chips.map((chip) => chip.textContent)).toEqual([
      formatDeltaPct(TOTAL_COST_DELTA.delta),
      formatDeltaPct(TOTAL_COST_DELTA.delta),
    ]);
  },
};

export const DeliveryComparisonNotAdopted: Story = {
  render: () => (
    <SessionsDeliveryDeltaSlotCard
      deltas={BOUNDED_DELTAS}
      label={PRS_SHIPPED_METRIC_CARD_LABEL}
      value="9"
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByTestId(DELTA_CHIP_TEST_ID)
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByTestId(KPI_DELTA_PLACEHOLDER_TEST_ID)
    ).not.toBeInTheDocument();
  },
};

export const DeliveryComparisonAdopted: Story = {
  render: () => (
    <SessionsDeliveryDeltaSlotCard
      deltas={DELIVERY_COMPARED_DELTAS}
      label={PRS_SHIPPED_METRIC_CARD_LABEL}
      value="9"
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId(DELTA_CHIP_TEST_ID)).toBeVisible();
  },
};

export const DeliveryComparisonDeclined: Story = {
  render: () => (
    <SessionsDeliveryDeltaSlotCard
      deltas={{ deliveryCompared: true, label: BOUNDED_DELTAS.label }}
      label={PRS_SHIPPED_METRIC_CARD_LABEL}
      value="9"
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(NO_COMPARISON_CHIP_LABEL)).toBeVisible();
    await expect(
      canvas.queryByText(NO_PRIOR_PERIOD_COPY)
    ).not.toBeInTheDocument();
  },
};

const DELIVERY_COMPARED_DELTAS: SessionSummaryDeltas = {
  ...BOUNDED_DELTAS,
  deliveryCompared: true,
  prsShipped: { delta: 33, deltaPolarity: MetricPolarity.HigherIsBetter },
};

function SessionsDeltaSlotCard({
  cardClassName,
  cardsLoading = false,
  deltaKey,
  deltas,
  detail,
  errored = false,
  honestLoadingEnabled = false,
  label,
  showingLocalFallback = false,
  value,
}: Readonly<{
  cardClassName?: string;
  cardsLoading?: boolean;
  deltaKey: SessionsDeltaKey;
  deltas: SessionSummaryDeltas | undefined;
  detail: string;
  errored?: boolean;
  honestLoadingEnabled?: boolean;
  label: string;
  showingLocalFallback?: boolean;
  value: string | null;
}>) {
  const comparableDeltas = resolveComparableDeltas(deltas, {
    cardsLoading,
    errored,
    showingLocalFallback,
  });
  const deltaTreatment = useMetricDeltaTreatment();
  return (
    <MetricCard
      className={cardClassName}
      detail={detail}
      {...deltaSlotProps(comparableDeltas, deltaKey, deltaTreatment)}
      deltaPlaceholder={
        honestLoadingEnabled
          ? honestSummaryDeltaPlaceholder(comparableDeltas)
          : shippedSummaryDeltaPlaceholder(comparableDeltas)
      }
      label={label}
      value={value}
    />
  );
}

function SessionsDeliveryDeltaSlotCard({
  deltas,
  label,
  value,
}: Readonly<{
  deltas: SessionSummaryDeltas | undefined;
  label: string;
  value: string | null;
}>) {
  const deliveryDeltas = deliveryComparableDeltas(deltas);
  const deltaTreatment = useMetricDeltaTreatment();
  return (
    <MetricCard
      detail="merged in range"
      {...deltaSlotProps(deliveryDeltas, "prsShipped", deltaTreatment)}
      deltaPlaceholder={deliveryDeltas ? <KpiDeltaPlaceholder /> : undefined}
      label={label}
      value={value}
    />
  );
}

const CLASS_SEPARATOR = /\s+/;

function unifiedPillClassNames(classes: string): string[] {
  return classes.trim().split(CLASS_SEPARATOR);
}

const UNIFIED_PILL_TONE_CARDS = [
  {
    deltaKey: "sessions",
    deltas: createSessionSummaryDeltasFixture({
      sessions: { delta: 18, deltaPolarity: MetricPolarity.HigherIsBetter },
    }),
    label: SESSIONS_METRIC_CARD_LABEL,
    sentiment: deltaSentiment(18, MetricPolarity.HigherIsBetter),
    value: "1,284",
  },
  {
    deltaKey: "tokens",
    deltas: createSessionSummaryDeltasFixture(),
    label: TOTAL_TOKENS_METRIC_CARD_LABEL,
    sentiment: deltaSentiment(-52, MetricPolarity.Neutral),
    value: "1.26B",
  },
  {
    deltaKey: "totalCost",
    deltas: createSessionSummaryDeltasFixture({
      totalCost: { delta: 18, deltaPolarity: MetricPolarity.LowerIsBetter },
    }),
    label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
    sentiment: deltaSentiment(18, MetricPolarity.LowerIsBetter),
    value: "$412",
  },
] as const satisfies ReadonlyArray<{
  deltaKey: SessionsDeltaKey;
  deltas: SessionSummaryDeltas;
  label: string;
  sentiment: DeltaSentiment;
  value: string;
}>;

export const UnifiedPillTones: Story = {
  tags: ["!manifest"],
  render: () => (
    <WithUnifiedDeltaPill>
      <SummaryCardRow>
        {UNIFIED_PILL_TONE_CARDS.map((tone) => (
          <SessionsDeltaSlotCard
            cardClassName={summaryCardClass()}
            deltaKey={tone.deltaKey}
            deltas={tone.deltas}
            detail={IN_RANGE_DETAIL}
            key={tone.label}
            label={tone.label}
            value={tone.value}
          />
        ))}
      </SummaryCardRow>
    </WithUnifiedDeltaPill>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chips = canvas.getAllByTestId(DELTA_CHIP_TEST_ID);
    await expect(chips).toHaveLength(UNIFIED_PILL_TONE_CARDS.length);

    for (const [index, tone] of UNIFIED_PILL_TONE_CARDS.entries()) {
      const chip = chips[index];
      for (const className of unifiedPillClassNames(
        deltaPillGeometryClass(tone.sentiment, MetricDeltaTreatment.UnifiedPill)
      )) {
        await expect(chip).toHaveClass(className);
      }
      for (const className of unifiedPillClassNames(
        deltaPillClass(tone.sentiment, MetricDeltaTreatment.UnifiedPill)
      )) {
        await expect(chip).toHaveClass(className);
      }
    }
  },
};
