import type { Meta, StoryObj } from "@storybook/react";
import { IssueDetailsTabDemo } from "./v2-issue-detail-tabs";

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Details Tab",
  tags: ["preview"],
  render: () => <IssueDetailsTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };
