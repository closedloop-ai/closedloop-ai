import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import {
  issueRelationship,
  projectReferences,
  RepositoryIssueMetadata,
  repositoryReference,
} from "./github-sync.story-fixtures";
import { repositoryIssueSnapshots } from "./github-sync-issue-snapshots";
import {
  GitHubSyncSource,
  type GitHubSyncSourceProps,
} from "./github-sync-source";

const meta = {
  title: "Composites/Shared/Artifact Detail/GitHub Sync Source",
  component: GitHubSyncSource,
  tags: ["autodocs", "stable"],
  argTypes: { projectsComplete: { control: "boolean" } },
  parameters: {
    docs: {
      description: {
        component:
          "Repository issue metadata comes from closedloop-ai/closedloop-ai, captured December 4, 2026. Sync states and Project references are synthetic. Projects could not be read with the capture token; repository stories preserve unavailable membership rather than claiming no Project.",
      },
    },
  },
  args: {
    relationship: issueRelationship,
    repository: repositoryReference,
    projects: projectReferences,
    projectsComplete: true,
  },
} satisfies Meta<typeof GitHubSyncSource>;
export default meta;
type Story = StoryObj<typeof meta>;
export const MultipleProjects: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("link", { name: "Delivery" })
    ).toHaveAttribute("href", projectReferences[0].href);
    await expect(canvas.getByRole("link", { name: "Launch" })).toBeVisible();
  },
};
const syncedLabel = /Synced with/;
export const Unavailable: Story = {
  args: { status: "Unavailable" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Unavailable")).toBeVisible();
    await expect(canvas.queryByText(syncedLabel)).not.toBeInTheDocument();
  },
};
export const Projectless: Story = {
  args: { projects: [] },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("No project")).toBeVisible();
  },
};
export const Pending: Story = {
  args: { relationship: { ...issueRelationship, state: "syncing" } },
};
export const Failed: Story = {
  args: { relationship: { ...issueRelationship, state: "error" } },
};
export const ProjectIdentity: Story = {
  args: {
    relationship: {
      provider: "github",
      label: "Delivery",
      href: projectReferences[0].href,
      state: "synced",
    },
    repository: undefined,
    projects: undefined,
  },
};
export const TypedMetadata: Story = {
  args: repositoryIssueArgs(0, "Open"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const label of repositoryIssueSnapshots[0].labels) {
      await expect(canvas.getByText(label.name, { exact: true })).toBeVisible();
    }
    await expect(canvas.getAllByText("Marisol Ashgrove")).toHaveLength(2);
    await expect(canvas.queryByText("No project")).not.toBeInTheDocument();
  },
};
export const Unassigned: Story = {
  args: repositoryIssueArgs(1, "Open"),
};
export const LongTitleNarrow: Story = {
  globals: { viewport: { value: "mobile1" } },
  args: repositoryIssueArgs(2, "Closed · Completed"),
};
export const Completed: Story = {
  args: repositoryIssueArgs(3, "Closed · Completed"),
};
export const NotPlanned: Story = {
  args: repositoryIssueArgs(4, "Closed · Not planned"),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("Closed · Not planned")
    ).toBeVisible();
  },
};
export const Duplicate: Story = {
  args: repositoryIssueArgs(5, "Closed · Duplicate"),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("Closed · Duplicate")
    ).toBeVisible();
  },
};
export const LoginWithoutDisplayName: Story = {
  args: repositoryIssueArgs(6, "Closed · Completed"),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByText("kaitoc")).toHaveLength(2);
  },
};

export const NativeProject: Story = {
  args: {
    projects: [
      {
        id: "native-delivery",
        name: "Delivery",
        href: "/acme/projects/native-delivery",
        external: false,
      },
    ],
  },
};

export const IncompleteProjects: Story = {
  args: {
    projects: [],
    projectsComplete: false,
    projectsStatus: "Project membership unavailable",
  },
};

function repositoryIssueArgs(
  index: number,
  stateLabel: string
): Partial<GitHubSyncSourceProps> {
  const issue = repositoryIssueSnapshots[index];
  if (!issue) {
    throw new Error(`Missing repository issue fixture ${index}`);
  }
  return {
    relationship: {
      ...issueRelationship,
      href: issue.url,
      label: `closedloop-ai/closedloop-ai#${issue.number}`,
    },
    projects: [],
    projectsComplete: false,
    projectsStatus: "Project membership unavailable",
    children: <RepositoryIssueMetadata issue={issue} stateLabel={stateLabel} />,
  };
}
