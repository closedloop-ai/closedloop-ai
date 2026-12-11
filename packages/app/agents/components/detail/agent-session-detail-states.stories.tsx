import type { Meta, StoryObj } from "@storybook/react";
import {
  SessionDetailLoading,
  SessionDetailNotFound,
  SessionDetailProviderError,
} from "./agent-session-detail-states";

const meta = {
  title: "Composites v1.0/Agents/Detail/Agent Session Detail States",
  component: SessionDetailNotFound,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="flex h-screen min-h-0 flex-col bg-background">
        <Story />
      </div>
    ),
  ],
  args: { backHref: "/sessions" },
} satisfies Meta<typeof SessionDetailNotFound>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  render: () => <SessionDetailLoading />,
  parameters: { controls: { exclude: ["backHref"] } },
};

export const NotFound: Story = {};

export const ProviderError: Story = {
  render: (args) => <SessionDetailProviderError backHref={args.backHref} />,
};
