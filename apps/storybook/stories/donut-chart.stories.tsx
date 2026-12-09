import { spendByOutcomeFixture } from "@repo/app/insights/components/insights-section-fixtures";
import {
  SPEND_OUTCOME_COLORS,
  SPEND_OUTCOME_TEXTURE_MARK_COLORS,
  SPEND_OUTCOME_TEXTURES,
} from "@repo/app/insights/lib/spend-outcome-palette";
import { DonutChart } from "@repo/design-system/components/ui/donut-chart";
import type { Meta, StoryObj } from "@storybook/react";

const donutData = [
  { key: "planning", label: "Planning", value: 18 },
  { key: "build", label: "Build", value: 42 },
  { key: "review", label: "Review", value: 27 },
  { key: "verify", label: "Verify", value: 14 },
];

const partialOutcomeColors: Record<string, string> = Object.fromEntries(
  spendByOutcomeFixture
    .slice(0, -1)
    .map((bucket) => [bucket.key, SPEND_OUTCOME_COLORS[bucket.key]])
);

const meta = {
  title: "Composites v1.0/Charts/Donut Chart",
  component: DonutChart,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
  args: {
    data: donutData,
  },
  decorators: [
    (Story) => (
      <div className="h-72 w-[520px] rounded-lg border bg-card p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DonutChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  args: {
    data: [],
    emptyMessage: "No categories matched the current filters.",
  },
};

export const WithSharePercent: Story = {
  args: {
    data: [
      { key: "clean", label: "Ended clean", value: 10 },
      { key: "errored", label: "Ended with error", value: 10 },
      { key: "running", label: "Still running", value: 10 },
    ],
    showSharePercent: true,
  },
};

export const SemanticColors: Story = {
  args: {
    data: spendByOutcomeFixture,
    colorByKey: SPEND_OUTCOME_COLORS,
    showSharePercent: true,
  },
};

export const PartialSemanticColors: Story = {
  args: {
    data: spendByOutcomeFixture,
    colorByKey: partialOutcomeColors,
    showSharePercent: true,
  },
};

export const LongLabelsNarrow: Story = {
  args: {
    data: [
      {
        key: "clean",
        label: "Ended clean without any unrecovered error",
        value: 34,
      },
      {
        key: "errored",
        label: "Ended with an unrecovered harness error",
        value: 33,
      },
      {
        key: "unknown",
        label: "Outcome was never recorded by the collector",
        value: 33,
      },
    ],
    showSharePercent: true,
  },
  decorators: [
    (Story) => (
      <div className="h-72 w-[320px] rounded-lg border bg-background p-4">
        <Story />
      </div>
    ),
  ],
};

export const RedundantSliceTextures: Story = {
  args: {
    data: [
      { key: "clean", label: "Ended clean", value: 45 },
      { key: "unknown", label: "Not recorded", value: 32 },
      { key: "errored", label: "Ended with error", value: 15 },
      { key: "running", label: "Still running", value: 8 },
    ],
    colorByKey: SPEND_OUTCOME_COLORS,
    showSharePercent: true,
    textureByKey: SPEND_OUTCOME_TEXTURES,
    textureMarkColorByKey: SPEND_OUTCOME_TEXTURE_MARK_COLORS,
  },
};

export const RedundantSliceTexturesSmallTile: Story = {
  args: RedundantSliceTextures.args,
  decorators: [
    (Story) => (
      <div className="h-40 w-64 rounded-lg border bg-card p-2">
        <Story />
      </div>
    ),
  ],
};

export const WithPopulationResidual: Story = {
  args: {
    data: [
      { key: "Bash", label: "Bash", value: 30 },
      { key: "Read", label: "Read", value: 20 },
      { key: "Edit", label: "Edit", value: 12 },
      { key: "Grep", label: "Grep", value: 8 },
    ],
    omittedCount: 5,
    otherSeriesLabel: "Other tools",
    showSharePercent: true,
    total: 100,
  },
};

export const WithPopulationResidualAsShipped: Story = {
  args: {
    ...WithPopulationResidual.args,
    showSharePercent: false,
  },
};
