import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import type { Meta, StoryObj } from "@storybook/react";
import {
  GitHubConnectReturnNotice,
  GitHubConnectReturnVariant,
} from "./github-connect-return-notice";

const meta = {
  title: "Composites v1.0/Branches/GitHub Connect Return Notice",
  component: GitHubConnectReturnNotice,
  tags: ["deprecated", "autodocs"],
} satisfies Meta<typeof GitHubConnectReturnNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Connected: Story = {
  args: {
    status: GitHubConnectReturnStatus.Connected,
    variant: GitHubConnectReturnVariant.List,
  },
};

export const ErrorInDetail: Story = {
  args: {
    status: GitHubConnectReturnStatus.Error,
    variant: GitHubConnectReturnVariant.Detail,
  },
};
