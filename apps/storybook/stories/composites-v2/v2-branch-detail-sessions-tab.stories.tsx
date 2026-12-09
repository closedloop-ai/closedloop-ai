import type { Meta, StoryObj } from "@storybook/react";
import { BranchSessionsTabDemo } from "./v2-branch-detail-tabs";

const meta = {
  title: "Composites/Artifacts/Branches/Branch Detail/Sessions Tab",
  tags: ["stable"],
  render: () => <BranchSessionsTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };
