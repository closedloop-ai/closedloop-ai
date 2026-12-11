import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  DestinationHost,
  issueRelationship,
} from "./github-sync.story-fixtures";
import { GitHubSyncCommentDestination } from "./github-sync-comment-destination";

const meta = {
  title: "Composites/Shared/Artifact Detail/GitHub Sync Comment Destination",
  component: GitHubSyncCommentDestination,
  tags: ["autodocs", "stable"],
  argTypes: { disabled: { control: "boolean" } },
  render: (args) => <DestinationHost {...args} />,
  args: { shared: true, onSharedChange: fn(), relationship: issueRelationship },
} satisfies Meta<typeof GitHubSyncCommentDestination>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Shared: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Private note" }));
    await expect(args.onSharedChange).toHaveBeenCalledWith(false);
    await expect(
      canvas.getByText("Private notes remain private.")
    ).toBeVisible();
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
  },
};
export const PrivateNote: Story = { args: { shared: false } };
export const Pending: Story = {
  args: { relationship: { ...issueRelationship, state: "syncing" } },
};
export const FailedPublication: Story = {
  args: { relationship: { ...issueRelationship, state: "error" } },
};
export const Restricted: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("radio", { name: "GitHub" })
    ).toBeDisabled();
  },
};
