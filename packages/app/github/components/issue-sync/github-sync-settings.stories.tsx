import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import {
  ProjectTeamSelectorFixture,
  SettingsHost,
} from "./github-sync.story-fixtures";
import { GitHubSyncSettings } from "./github-sync-settings";

const meta = {
  title: "Composites/Workspace Menu/Settings/Plugins/GitHub Sync Settings",
  component: GitHubSyncSettings,
  tags: ["autodocs", "stable"],
  argTypes: {
    canManage: { control: "boolean" },
    isLoading: { control: "boolean" },
    statusTitle: { control: "text" },
  },
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "Repository identity is real. Progress counts, sync health, permission transitions and Project counts are synthetic state fixtures, not a live connection report.",
      },
    },
  },
  render: (args) => <SettingsHost {...args} />,
  args: {
    enabled: true,
    canManage: true,
    statusTitle: "Up to date",
    statusDescription: "Issues and Projects are synced with GitHub.",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Up to date",
        description: "184 issues · 2 Projects",
      },
    ],
    onEnabledChange: fn(),
  },
} satisfies Meta<typeof GitHubSyncSettings>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Current: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("switch", { name: "Enable issue sync" })
    );
    await expect(args.onEnabledChange).toHaveBeenCalledWith(false);
    await expect(canvas.getByRole("switch")).not.toBeChecked();
  },
};
export const Loading: Story = {
  args: {
    isLoading: true,
    statusTitle: "Loading",
    statusDescription: undefined,
    repositories: [],
  },
};
export const Unavailable: Story = {
  args: {
    statusTitle: "Unavailable",
    statusDescription: "GitHub sync status could not be loaded.",
    repositories: [],
  },
};
export const Disabled: Story = {
  args: {
    enabled: false,
    statusTitle: "Disabled",
    statusDescription: "Issue sync is disabled.",
    repositories: [],
  },
};
export const Importing: Story = {
  args: {
    statusTitle: "Syncing",
    statusDescription: "Importing issues and Projects.",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Syncing",
        description: "92 issues imported · 8 changes pending",
      },
    ],
  },
};
export const Pending: Story = {
  args: {
    statusTitle: "Pending",
    statusDescription: "Changes are waiting to publish to GitHub.",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Pending",
        description: "8 changes pending",
      },
    ],
  },
};
export const Saving: Story = {
  args: {
    isSaving: true,
    statusTitle: "Saving",
    statusDescription: "Saving sync settings.",
    repositories: [],
  },
};
export const ReadOnly: Story = {
  args: {
    canManage: false,
    readOnlyMessage: "Only workspace admins can change sync settings.",
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("switch")).toBeDisabled();
  },
};
export const MissingWriteGrant: Story = {
  args: {
    statusTitle: "GitHub write access required",
    statusDescription: "Changes cannot publish to GitHub.",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Write access required",
      },
    ],
    permissionMessage:
      "Connect your GitHub account with write access to publish changes.",
    onReviewPermissions: fn(),
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Review permissions" })
    );
    await expect(args.onReviewPermissions).toHaveBeenCalled();
  },
};
export const ProjectPermissionMissing: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByText("Issues and Projects are synced with GitHub.")
    ).not.toBeInTheDocument();
    await expect(canvas.queryByText("Up to date")).not.toBeInTheDocument();
  },
  args: {
    statusTitle: "Project access required",
    statusDescription: "Project sync is waiting for GitHub access.",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Project access required",
      },
    ],
    permissionMessage:
      "GitHub Project access is required to sync Project fields and membership.",
    onReviewPermissions: fn(),
  },
};
export const Suspended: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("Up to date")).not.toBeInTheDocument();
    await expect(canvas.getByText("Suspended")).toBeVisible();
  },
  args: {
    statusTitle: "GitHub connection suspended",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Suspended",
      },
    ],
    statusDescription: "Restore the GitHub connection to continue syncing.",
    permissionMessage: "Review the GitHub installation permissions.",
    onReviewPermissions: fn(),
  },
};
export const Failed: Story = {
  args: {
    statusTitle: "Sync failed",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Sync failed",
      },
    ],
    statusDescription: "GitHub could not publish the latest changes.",
    onRetry: fn(),
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Retry sync" })
    );
    await expect(args.onRetry).toHaveBeenCalled();
  },
};
export const Conflict: Story = {
  args: {
    statusTitle: "Conflicting changes",
    repositories: [
      {
        id: "repo-console",
        name: "closedloop-ai/closedloop-ai",
        status: "Conflicting changes",
      },
    ],
    statusDescription: "Review the competing changes before publishing.",
  },
};
export const Narrow: Story = {
  globals: { viewport: { value: "mobile1" } },
  args: {
    statusTitle: "Syncing",
    statusDescription: "Importing issues and Projects.",
    repositories: [
      {
        id: "repo-long",
        name: "closedloop/a-repository-with-a-long-name-for-integration-work",
        status: "Syncing",
        description: "184 issues · 2 Projects",
      },
    ],
  },
};

export const ProjectTeamConfiguration: Story = {
  args: { projectConfiguration: <ProjectTeamSelectorFixture /> },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("combobox", { name: "Team" }));
    await userEvent.click(screen.getByRole("option", { name: "ClosedLoop" }));
    await expect(
      canvas.getByRole("combobox", { name: "Team" })
    ).toHaveTextContent("ClosedLoop");
  },
};
