import type { Meta, StoryObj } from "@storybook/react";
import { MyTasksRecencyEmptyState } from "./my-tasks-recency-empty-state";

const meta = {
  title: "Composites v1.0/My Tasks/My Tasks Recency Empty State",
  component: MyTasksRecencyEmptyState,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "padded",
  },
  args: {
    onShowAll: () => undefined,
  },
} satisfies Meta<typeof MyTasksRecencyEmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Narrow: Story = {
  parameters: {
    viewport: { defaultViewport: "mobile1" },
  },
};
