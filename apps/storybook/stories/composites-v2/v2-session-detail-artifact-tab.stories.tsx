import type { Meta, StoryObj } from "@storybook/react";
import { SessionArtifactTabDemo } from "./v2-session-detail-tabs";

const meta = {
  title: "Composites/Artifacts/Sessions/Session Detail/Artifact Tab",
  tags: ["stable"],
  render: () => <SessionArtifactTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };
