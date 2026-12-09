import { SegmentedBar } from "@repo/design-system/components/ui/primitives/segmented-bar";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const PHASE_SPEND = [
  {
    key: "planning",
    label: "Planning",
    value: 1840,
    formattedValue: "$18.40",
    colorClassName: "bg-chart-1",
  },
  {
    key: "implementation",
    label: "Implementation",
    value: 6210,
    formattedValue: "$62.10",
    colorClassName: "bg-chart-2",
  },
  {
    key: "review",
    label: "Review",
    value: 950,
    formattedValue: "$9.50",
    colorClassName: "bg-chart-3",
  },
];
const PHASE_TOTAL = PHASE_SPEND.reduce((sum, item) => sum + item.value, 0);

const meta = {
  title: "Primitives/Data Display/Segmented Bar",
  component: SegmentedBar,
  tags: ["stable", "autodocs"],
  parameters: { layout: "padded" },
  args: { segments: PHASE_SPEND, total: PHASE_TOTAL, showLegend: true },
  argTypes: {
    showLegend: { control: "boolean" },
    segments: { control: false },
    total: { control: false },
    className: { control: false },
  },
} satisfies Meta<typeof SegmentedBar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("Implementation")
    ).toBeVisible();
  },
};

export const WithoutLegend: Story = {
  args: { showLegend: false },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByText("Implementation")
    ).toBeNull();
  },
};
