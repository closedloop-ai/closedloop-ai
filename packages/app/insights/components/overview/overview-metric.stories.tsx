import type { Meta, StoryObj } from "@storybook/react";
import { OverviewMetric } from "./overview-metric";

const meta: Meta<typeof OverviewMetric> = {
  title: "Primitives v1.0/Data Display/Overview Metric",
  component: OverviewMetric,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
};

export default meta;
type Story = StoryObj<typeof OverviewMetric>;

export const Default: Story = {
  args: {
    label: "Cost per merged PR",
    value: "$12.40",
    detail: "214 PRs merged in range",
  },
};

export const NoValue: Story = {
  args: {
    label: "Cost per merged PR",
    value: "—",
    detail: "No merged PR carries a line count yet",
  },
};

export const LongValueTruncates: Story = {
  args: {
    label: "Top model",
    value: "claude-opus-5-20260114-extended-thinking-1m-context",
    detail: "62% of tokens across 1,284 sessions",
  },
};

export const LongLabel: Story = {
  args: {
    label: "Merged lines per non-subscription dollar",
    value: "118.4",
    detail: "84,212 lines across 214 merged PRs",
  },
};

export const RichDetail: Story = {
  args: {
    label: "Merged lines per dollar",
    value: "118.4",
    detail: (
      <>
        Counted <span className="font-medium">96</span> of 148 sessions with
        spend, across 11 repositories connected this month
      </>
    ),
  },
};

export const InAGrid: Story = {
  render: () => (
    <div className="grid grid-cols-3 gap-6">
      <OverviewMetric
        detail="214 PRs merged in range"
        label="Cost per merged PR"
        value="$12.40"
      />
      <OverviewMetric
        detail="8,240 tokens per thousand lines"
        label="Tokens per KLOC"
        value="8.2k"
      />
      <OverviewMetric
        detail="No merged PR carries a line count yet"
        label="Merged lines per dollar"
        value="—"
      />
    </div>
  ),
};
