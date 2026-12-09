import { DocumentsStaleRefreshNotice } from "@repo/app/documents/components/documents-stale-refresh-notice";
import { DocumentsIndexState } from "@repo/app/documents/lib/documents-index-state";
import { ArtifactListEmptyState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Composites v1.0/Documents/Documents Index Empty State",
  tags: ["deprecated"],
  component: ArtifactListEmptyState,
  parameters: { layout: "padded" },
} satisfies Meta<typeof ArtifactListEmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

export const FirstUseEmpty: Story = {
  args: {
    state: DocumentsIndexState.FirstUseEmpty,
    onRetry: () => {},
  },
};

export const NoResults: Story = {
  args: {
    state: DocumentsIndexState.NoResults,
    onRetry: () => {},
  },
};

export const StaleNoResults: Story = {
  args: {
    state: DocumentsIndexState.StaleNoResults,
    onRetry: () => {},
  },
};

export const BlockingError: Story = {
  args: {
    state: DocumentsIndexState.BlockingError,
    onRetry: () => {},
  },
};

export const StaleAfterFailedRefresh: StoryObj = {
  render: () => <DocumentsStaleRefreshNotice onRetry={() => {}} />,
};
