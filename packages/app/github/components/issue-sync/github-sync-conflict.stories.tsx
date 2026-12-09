import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { ConflictHost } from "./github-sync.story-fixtures";
import {
  GitHubSyncConflict,
  GitHubSyncConflictSide,
} from "./github-sync-conflict";

const meta = {
  title: "Composites/Shared/Artifact Detail/GitHub Sync Conflict",
  component: GitHubSyncConflict,
  tags: ["autodocs", "stable"],
  argTypes: {
    fieldLabel: { control: "text" },
    isResolving: { control: "boolean" },
  },
  render: (args) => <ConflictHost {...args} />,
  args: {
    open: true,
    onOpenChange: fn(),
    fieldLabel: "Issue description",
    localValue: "Ship issue and Project sync together.",
    githubValue: "Include Project fields and membership in the first release.",
    selectedSide: null,
    onSideChange: fn(),
    onResolve: fn(),
  },
} satisfies Meta<typeof GitHubSyncConflict>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ChooseValue: Story = {
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      body.getByRole("button", { name: "Resolve conflict" })
    ).toBeDisabled();
    await userEvent.click(
      body.getByRole("radio", { name: "Use GitHub value" })
    );
    await userEvent.click(
      body.getByRole("button", { name: "Resolve conflict" })
    );
    await expect(args.onResolve).toHaveBeenCalledWith(
      GitHubSyncConflictSide.GitHub
    );
  },
};
export const Status: Story = {
  args: {
    fieldLabel: "Status",
    localValue: "In progress",
    githubValue: "Done",
  },
};
export const Resolving: Story = {
  args: { selectedSide: GitHubSyncConflictSide.ClosedLoop, isResolving: true },
};
export const NewerRemoteRevision: Story = {
  args: {
    error:
      "The GitHub value changed again. Review the latest values before resolving.",
  },
};
export const FailedResolution: Story = {
  args: {
    selectedSide: GitHubSyncConflictSide.GitHub,
    error: "The selected value could not be published. Try again.",
  },
};
export const Cancel: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement.ownerDocument.body).getByRole("button", {
        name: "Cancel",
      })
    );
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

const longDescription = [
  "Mirror GitHub issues by repository, keeping their labels, assignees and status available in the ClosedLoop context graph.",
  "Link pull requests and branches to their issues. Preserve the distinction between a related pull request and one that closes the issue.",
  "Mirror existing GitHub Projects as linked ClosedLoop Projects. Sync their supported fields and issue membership in both directions. Issues without a GitHub Project remain projectless.",
  "Publish shared comments and issue updates to GitHub with deep links back to ClosedLoop. Keep private notes private. Show pending writes, publication failures and conflicting revisions explicitly.",
]
  .join("\n\n")
  .repeat(4);

export const LongDescriptionNarrow: Story = {
  globals: { viewport: { value: "mobile1" } },
  args: {
    localValue: longDescription,
    githubValue: `${longDescription}

Include Project fields and membership in the first release.`,
  },
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(body.getByRole("dialog")).toBeVisible();
    await userEvent.click(
      body.getByRole("radio", { name: "Use GitHub value" })
    );
    await userEvent.click(
      body.getByRole("button", { name: "Resolve conflict" })
    );
    await expect(args.onResolve).toHaveBeenCalledWith(
      GitHubSyncConflictSide.GitHub
    );
  },
};
