import { GatedMetricIndicatorVariant } from "@repo/app/shared/components/gated-metric-indicator";
import type { Meta, StoryObj } from "@storybook/react";
import { GitHubConnectAction } from "../../github/lib/github-connect-action";
import { ConnectGitHubIndicator } from "./connect-github-indicator";

const meta = {
  title: "Primitives v1.0/Data Display/Connect GitHub Indicator",
  component: ConnectGitHubIndicator,
  tags: ["deprecated", "autodocs"],
  args: {
    connect: {
      action: GitHubConnectAction.Connect,
      onConnect: () => undefined,
    },
  },
} satisfies Meta<typeof ConnectGitHubIndicator>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Centered: Story = {
  args: {
    variant: GatedMetricIndicatorVariant.Centered,
  },
};

export const Banner: Story = {
  args: {
    variant: GatedMetricIndicatorVariant.Banner,
  },
};
