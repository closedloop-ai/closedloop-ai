import {
  ARTIFACT_PRIORITY_UNSET_FLAG_KEY,
  ARTIFACT_TAGS_FEATURE_FLAG_KEY,
} from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { IssueStatus } from "@repo/api/src/types/document";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import {
  ISSUE_DESIGN_ARTIFACT,
  ISSUE_DESIGN_STATUS_STRIP,
} from "@repo/app/issues/components/detail-design/issue-detail-design-fixtures";
import { IssueStatusStrip } from "@repo/app/issues/components/status-strip/issue-status-strip";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

// No controls: every prop is the page's fixture issue, and each story picks

const strip = ISSUE_DESIGN_STATUS_STRIP;

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Status Strip",
  component: IssueStatusStrip,
  tags: ["preview"],
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: {
      enabledFlags: [],
    },
  },
  args: {
    issueId: "issue-design-iss-0005",
    metadata: strip.metadata,
    dueDate: strip.dueDate,
  },
} satisfies Meta<typeof IssueStatusStrip>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByText(ISSUE_DESIGN_ARTIFACT.slug)
    ).not.toBeInTheDocument();
    await expect(canvas.getByText("Due date")).toBeVisible();
    await expect(canvas.queryByText("Add tag")).toBeNull();
  },
};

export const Empty: Story = {
  args: {
    metadata: {
      ...strip.metadata,
      assignee: null,
      priority: null,
      status: IssueStatus.Triage,
    },
    dueDate: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(NO_PRIORITY_LABEL)).toBeVisible();
    await expect(canvas.queryByText("Medium")).toBeNull();
  },
};

export const InProgress: Story = {
  args: {
    metadata: {
      ...strip.metadata,
      status: IssueStatus.InProgress,
    },
    dueDate: null,
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
