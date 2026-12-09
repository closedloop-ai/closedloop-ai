import { ARTIFACT_STATUS_LABEL_HONESTY_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import {
  ISSUE_STATUS_OPTIONS,
  type IssueStatus,
} from "@repo/api/src/types/document";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { ISSUE_STATUS_LABELS } from "@repo/app/shared/lib/artifact-status-labels";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { IssueStatusIcon } from "./issue-status-icon";

const withStatusLabelHonesty: Decorator = (Story) => (
  <FeatureFlagAdapterProvider
    adapter={createStaticFeatureFlagAdapter({
      enabledFlags: [],
    })}
  >
    <Story />
  </FeatureFlagAdapterProvider>
);

const meta = {
  title: "Composites v1.0/Documents/Issue Status Icon",
  component: IssueStatusIcon,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    status: { control: "select", options: ISSUE_STATUS_OPTIONS },
    size: { control: "select", options: [16, 20] },
  },
  parameters: { layout: "centered" },
} satisfies Meta<typeof IssueStatusIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { status: ISSUE_STATUS_OPTIONS[0] },
};

export const UnknownStatus: Story = {
  args: { status: "BRANCH_MERGED" as IssueStatus },
  decorators: [withStatusLabelHonesty],
};

export const AllStatuses: Story = {
  tags: ["!manifest"],
  args: { status: ISSUE_STATUS_OPTIONS[0] },
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      {ISSUE_STATUS_OPTIONS.map((status) => (
        <div
          key={status}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <IssueStatusIcon status={status as IssueStatus} />
          <span style={{ fontSize: 11 }}>
            {ISSUE_STATUS_LABELS[status as IssueStatus]}
          </span>
        </div>
      ))}
    </div>
  ),
};
