import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { GitHubIssueMetadata } from "./github-issue-metadata";
import { repositoryIssueDetailSnapshot } from "./github-sync-issue-snapshots";

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/GitHub Issue Metadata",
  component: GitHubIssueMetadata,
  tags: ["autodocs", "stable"],
  argTypes: {
    metadata: { control: false },
    fieldControls: {
      control: false,
      description:
        "Native host controls; these fixtures show observed source values.",
    },
  },
  parameters: {
    docs: {
      description: {
        component:
          "Read-only source metadata from repository issue #7711, captured December 4, 2026. Native issue properties retain their existing editors. Missing older-server metadata stays absent; malformed provider values use the existing unavailable state.",
      },
    },
  },
} satisfies Meta<typeof GitHubIssueMetadata>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ObservedREST7711: Story = {
  args: { metadata: repositoryIssueDetailSnapshot },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("2")).toBeVisible();
    await expect(canvas.getByText("0 / 0")).toBeVisible();
  },
};
export const MissingOldServerMetadata: Story = {
  args: { metadata: undefined },
};
export const MalformedUnavailable: Story = {
  args: { metadata: { comments: -1 } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toBeVisible();
  },
};
