import { INSIGHTS_SPEND_OUTCOME_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";
import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsSection } from "@repo/api/src/types/insights";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import {
  makeAgentsSections,
  makeDeliverySections,
  spendByOutcomeFixture,
} from "./insights-section-fixtures";
import { MetricPicker } from "./metric-picker";

const agentsSections = makeAgentsSections(spendByOutcomeFixture);
const deliverySections = makeDeliverySections([
  ["2026-01-01", 8],
  ["2026-01-02", 18],
  ["2026-01-03", 13],
]);

const COST_BY_MODEL_TILE_ID = "chart:modelBreakdown:donut";
const SPEND_BY_OUTCOME_TILE_ID = "chart:spendByOutcome";
const SPEND_BY_OUTCOME_DONUT_TILE_ID = "chart:spendByOutcome:donut";

const noop = () => {};

const nonePinned = (_id: string): boolean => false;

function onlyPinned(pinnedId: string): (id: string) => boolean {
  return (id: string): boolean => id === pinnedId;
}

function withSpendOutcomeFlag(children: ReactNode) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

const meta = {
  title: "Composites v1.0/Insights/Metric Picker",
  component: MetricPicker,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    onOpenChange: noop,
    isPinned: nonePinned,
    onPinTile: noop,
    onReplaceTile: noop,
    onUnpinTile: noop,
    getTileSettings: () => ({}),
    availableSections: [InsightsSection.Agents],
    sections: agentsSections,
    comparisonAvailable: false,
  },
} satisfies Meta<typeof MetricPicker>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AddMetric: Story = {};

export const SpendOutcomeFlagOff: Story = {
  args: {
    editingTileId: COST_BY_MODEL_TILE_ID,
    isPinned: onlyPinned(COST_BY_MODEL_TILE_ID),
  },
};

export const SpendOutcomeFlagOn: Story = {
  args: {
    editingTileId: COST_BY_MODEL_TILE_ID,
    isPinned: onlyPinned(COST_BY_MODEL_TILE_ID),
  },
  decorators: [(Story) => withSpendOutcomeFlag(<Story />)],
};

export const EditingPinnedSpendOutcomeTile: Story = {
  args: {
    editingTileId: SPEND_BY_OUTCOME_TILE_ID,
    isPinned: onlyPinned(SPEND_BY_OUTCOME_TILE_ID),
  },
  decorators: [(Story) => withSpendOutcomeFlag(<Story />)],
};

export const EditingPinnedSpendOutcomeDonutTile: Story = {
  args: {
    editingTileId: SPEND_BY_OUTCOME_DONUT_TILE_ID,
    isPinned: onlyPinned(SPEND_BY_OUTCOME_DONUT_TILE_ID),
  },
  decorators: [(Story) => withSpendOutcomeFlag(<Story />)],
};

export const UnavailableWithConnectGitHub: Story = {
  args: {
    availableSections: [InsightsSection.Delivery],
    sections: deliverySections,
    getTileAvailability: () => ({ state: BranchKpiState.Gated }),
    githubConnect: {
      action: GitHubConnectAction.Connect,
      href: "https://example.com/connect/github",
    },
  },
};
