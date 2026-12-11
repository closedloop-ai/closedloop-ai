import { KpiDeltaBasis, KpiFormat } from "@repo/api/src/types/insights";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { Meta, StoryObj } from "@storybook/react";
import { InsightsKpiKey } from "../lib/kpi-polarity";
import { KpiMetricTile } from "./kpi-stat-tile";

const PinnedKpiMetricTileCanvas = () => (
  <div className="group h-[180px] w-[300px]">
    <KpiMetricTile
      kpi={{
        key: InsightsKpiKey.Merged,
        label: "Merged PRs",
        value: 128,
        format: KpiFormat.Number,
        sub: "PRs found in local sessions",
        deltaPct: null,
      }}
      onEditTile={noop}
      onResizeWidth={noopResize}
      onTogglePin={noop}
      pinned
      polarity={MetricPolarity.HigherIsBetter}
      showDragHandle
      showResizeControls
      tileId="kpi:merged"
      title="Merged PRs"
    />
  </div>
);

const RisingDeltaPolarityCanvas = () => (
  <div className="flex gap-4">
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Merged,
          label: "Merged PRs",
          value: 128,
          format: KpiFormat.Number,
          sub: "PRs found in local sessions",
          deltaPct: 38,
        }}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId="kpi:merged"
        title="Merged PRs"
      />
    </div>
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Cost,
          label: "Cost",
          value: 123_607,
          format: KpiFormat.Currency,
          sub: "Estimated agent spend",
          deltaPct: 38,
        }}
        pinned={false}
        polarity={MetricPolarity.LowerIsBetter}
        tileId="kpi:cost"
        title="Cost"
      />
    </div>
  </div>
);

const MutedTrioCanvas = () => (
  <div className="flex gap-4">
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Tokens,
          label: "Tokens",
          value: 4_120_000,
          format: KpiFormat.Number,
          sub: "Total tokens across sessions",
          deltaPct: 38,
        }}
        pinned={false}
        polarity={MetricPolarity.Neutral}
        tileId="kpi:tokens"
        title="Tokens"
      />
    </div>
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Merged,
          label: "Merged PRs",
          value: 128,
          format: KpiFormat.Number,
          sub: "PRs found in local sessions",
          deltaPct: 0,
        }}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId="kpi:merged"
        title="Merged PRs"
      />
    </div>
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Sessions,
          label: "Sessions",
          value: 512,
          format: KpiFormat.Number,
          sub: "Sessions in range",
          deltaPct: null,
        }}
        pinned={false}
        polarity={MetricPolarity.Neutral}
        tileId="kpi:sessions"
        title="Sessions"
      />
    </div>
  </div>
);

const NoComparisonReasonsCanvas = () => (
  <div className="flex gap-4">
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Merged,
          label: "Merged PRs",
          value: 422,
          format: KpiFormat.Number,
          sub: "PRs merged in range",
          deltaPct: null,
          deltaBasis: KpiDeltaBasis.Computed,
        }}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId="kpi:merged"
        title="Merged PRs"
      />
    </div>
    <div className="group h-[180px] w-[300px]">
      <KpiMetricTile
        kpi={{
          key: InsightsKpiKey.Kloc,
          label: "KLOC merged",
          value: 863.5,
          format: KpiFormat.Number,
          sub: "thousand lines landed",
          deltaPct: null,
          deltaBasis: KpiDeltaBasis.NotComputed,
        }}
        pinned={false}
        polarity={MetricPolarity.HigherIsBetter}
        tileId="kpi:kloc"
        title="KLOC merged"
      />
    </div>
  </div>
);

const meta = {
  title: "Composites v1.0/Insights/KPI Metric Tile",
  component: PinnedKpiMetricTileCanvas,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof PinnedKpiMetricTileCanvas>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PinnedWithInfo: Story = {};

export const RisingDeltaByPolarity: Story = {
  render: () => <RisingDeltaPolarityCanvas />,
  tags: ["!manifest"],
};

export const MutedStatesTrio: Story = {
  render: () => <MutedTrioCanvas />,
  tags: ["!manifest"],
};

export const NoComparisonReasons: Story = {
  render: () => <NoComparisonReasonsCanvas />,
  tags: ["!manifest"],
  play: ({ canvasElement }) => {
    const chips = canvasElement.querySelectorAll<HTMLButtonElement>(
      '[data-testid="kpi-delta-placeholder"]'
    );
    chips[1]?.focus();
  },
};

function noop() {
  return undefined;
}

function noopResize() {
  return undefined;
}
