import { KpiDeltaBasis } from "@repo/api/src/types/insights";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { Meta, StoryObj } from "@storybook/react";
import { userEvent } from "storybook/test";
import { kpiNoComparisonReason } from "../lib/kpi-no-comparison-copy";
import { KpiDeltaPlaceholder } from "./kpi-delta-placeholder";
import { DASHBOARD_METRIC_CARD_CLASS_NAME } from "./overview/dashboard-card";

const CARD_WIDTH_CLASS = "w-[220px]";

const TAB_LIMIT = 12;

const PillNoComparisonCanvas = () => (
  <div className="flex gap-3">
    <div className={CARD_WIDTH_CLASS}>
      <MetricCard
        className={DASHBOARD_METRIC_CARD_CLASS_NAME}
        deltaPlaceholder={
          <KpiDeltaPlaceholder
            reason={kpiNoComparisonReason(KpiDeltaBasis.Computed)}
          />
        }
        info={{ what: "PRs merged in range" }}
        label="Merged PRs"
        value={422}
      />
    </div>
    <div className={CARD_WIDTH_CLASS}>
      <MetricCard
        className={DASHBOARD_METRIC_CARD_CLASS_NAME}
        deltaPlaceholder={
          <KpiDeltaPlaceholder
            reason={kpiNoComparisonReason(KpiDeltaBasis.NotComputed)}
          />
        }
        info={{ what: "Thousand lines landed" }}
        label="KLOC merged"
        unitLabel="KLOC"
        value={863.5}
      />
    </div>
    <div className={CARD_WIDTH_CLASS}>
      <MetricCard
        className={DASHBOARD_METRIC_CARD_CLASS_NAME}
        delta={12}
        deltaLabel="MoM"
        deltaPolarity={MetricPolarity.HigherIsBetter}
        info={{ what: "Sessions in range" }}
        label="Sessions"
        value={1284}
      />
    </div>
  </div>
);

const meta = {
  title: "Composites v1.0/Insights/KPI Delta Placeholder",
  component: PillNoComparisonCanvas,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof PillNoComparisonCanvas>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PillNoComparisonReasons: Story = {
  tags: ["!manifest"],
  play: async ({ canvasElement }) => {
    const chips = canvasElement.querySelectorAll<HTMLButtonElement>(
      '[data-testid="kpi-delta-placeholder"]'
    );
    const target = chips[1];
    if (!target) {
      return;
    }
    for (let step = 0; step < TAB_LIMIT; step++) {
      if (document.activeElement === target) {
        return;
      }
      await userEvent.tab();
    }
  },
};
