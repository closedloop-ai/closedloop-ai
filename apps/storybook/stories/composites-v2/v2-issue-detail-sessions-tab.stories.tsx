import type { Meta, StoryObj } from "@storybook/react";
import { IssueSessionsTabDemo } from "./v2-issue-detail-tabs";

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Sessions Tab",
  tags: ["preview"],
  render: () => <IssueSessionsTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };
