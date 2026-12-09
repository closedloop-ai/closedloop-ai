import type { Meta, StoryObj } from "@storybook/react";
import { DocumentDetailsTabDemo } from "./v2-document-detail-tabs";

const meta = {
  title: "Composites/Artifacts/Documents/Document Detail/Details Tab",
  tags: ["preview"],
  render: () => <DocumentDetailsTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };
