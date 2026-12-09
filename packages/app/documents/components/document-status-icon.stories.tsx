import { ARTIFACT_STATUS_LABEL_HONESTY_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import {
  DOCUMENT_STATUS_OPTIONS,
  type DocumentStatus,
} from "@repo/api/src/types/document";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DOCUMENT_STATUS_LABELS } from "@repo/app/shared/lib/artifact-status-labels";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { DocumentStatusIcon } from "./document-status-icon";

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
  title: "Composites v1.0/Documents/Document Status Icon",
  component: DocumentStatusIcon,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    status: { control: "select", options: DOCUMENT_STATUS_OPTIONS },
    size: { control: "select", options: [16, 20] },
  },
  parameters: { layout: "centered" },
} satisfies Meta<typeof DocumentStatusIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { status: DOCUMENT_STATUS_OPTIONS[0] },
};

export const UnknownStatus: Story = {
  args: { status: "BRANCH_MERGED" as DocumentStatus },
  decorators: [withStatusLabelHonesty],
};

export const AllStatuses: Story = {
  tags: ["!manifest"],
  args: { status: DOCUMENT_STATUS_OPTIONS[0] },
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      {DOCUMENT_STATUS_OPTIONS.map((status) => (
        <div
          key={status}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <DocumentStatusIcon status={status as DocumentStatus} />
          <span style={{ fontSize: 11 }}>
            {DOCUMENT_STATUS_LABELS[status as DocumentStatus]}
          </span>
        </div>
      ))}
    </div>
  ),
};
