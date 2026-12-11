import { ACTIVITY_QUERY_DATA } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import type { Meta, StoryObj } from "@storybook/react";
import { DocumentActivityTabDemo } from "./v2-document-detail-tabs";

const meta = {
  title: "Composites/Artifacts/Documents/Document Detail/Activity Tab",
  tags: ["preview"],
  render: () => <DocumentActivityTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { queryData: ACTIVITY_QUERY_DATA },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };
