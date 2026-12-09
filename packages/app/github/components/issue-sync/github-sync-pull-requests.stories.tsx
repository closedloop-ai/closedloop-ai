import {
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "@repo/api/src/types/branch-associated-pull-request";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { PullRequestsHost } from "./github-sync.story-fixtures";
import {
  GitHubPullRequestRelationship,
  GitHubSyncPullRequests,
} from "./github-sync-pull-requests";

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/GitHub Sync Pull Requests",
  component: GitHubSyncPullRequests,
  render: (args) => <PullRequestsHost {...args} />,
  tags: ["autodocs", "stable"],
  argTypes: {
    disabled: { control: "boolean" },
    message: { control: "text" },
  },
  parameters: {
    docs: {
      description: {
        component:
          "PR #8919 and its related reference to issue #7711 were observed in closedloop-ai/closedloop-ai on December 4, 2026. The source event has willCloseTarget:false. Closing, detach and publication transitions are synthetic interaction scenarios, not observed closing relationships.",
      },
    },
  },
  args: {
    selectedId: "PR_kwDOQ4gDpM8AAAABJYCI7g",
    relationship: GitHubPullRequestRelationship.Related,
    onChange: fn(),
    onRelationshipChange: fn(),
    onAttach: fn(),
    onDetach: fn(),
    collection: {
      items: [
        {
          id: "PR_kwDOQ4gDpM8AAAABJYCI7g",
          repositoryFullName: "closedloop-ai/closedloop-ai",
          number: 8919,
          title: "ISS-12580: Add the issue page's linked work card",
          url: "https://github.com/closedloop-ai/closedloop-ai/pull/8919",
          state: GitHubPRState.Merged,
          isDraft: false,
          reviewDecision: null,
          openedAt: "2026-10-19T16:34:07Z",
          closedAt: "2026-10-20T10:54:25Z",
          mergedAt: "2026-10-20T10:54:25Z",
        },
      ],
      selectedId: "PR_kwDOQ4gDpM8AAAABJYCI7g",
      selectionReason: BranchAssociatedPullRequestSelectionReason.Explicit,
      completeness: {
        state: BranchAssociatedPullRequestCompletenessState.Complete,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
  },
} satisfies Meta<typeof GitHubSyncPullRequests>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Related: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("radio", { name: "Related" })).toBeChecked();
    await userEvent.click(canvas.getByRole("radio", { name: "Closes issue" }));
    await expect(args.onRelationshipChange).toHaveBeenCalledWith(
      GitHubPullRequestRelationship.Closing
    );
    await expect(
      canvas.getByRole("radio", { name: "Closes issue" })
    ).toBeChecked();
    await expect(
      canvas.getByRole("radio", { name: "Related" })
    ).not.toBeChecked();
    await userEvent.click(
      canvas.getByRole("button", { name: "Attach pull request" })
    );
    await expect(args.onAttach).toHaveBeenCalled();
  },
};
export const Unavailable: Story = {
  args: {
    collection: undefined,
    selectedId: null,
    onDetach: undefined,
    disabled: true,
  },
};

export const Closing: Story = {
  args: { relationship: GitHubPullRequestRelationship.Closing },
};
export const Detach: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Detach pull request" })
    );
    await expect(args.onDetach).toHaveBeenCalled();
  },
};
export const Pending: Story = {
  args: {
    disabled: true,
    message: "Publishing the pull request relationship to GitHub.",
  },
};
export const Failed: Story = {
  args: {
    message: "The pull request relationship could not be published. Try again.",
  },
};
export const NoSelection: Story = {
  args: { selectedId: null, onDetach: undefined },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Attach pull request" })
    ).toBeDisabled();
  },
};
export const ClosingOnly: Story = {
  args: {
    relationship: GitHubPullRequestRelationship.Closing,
    allowedRelationships: [GitHubPullRequestRelationship.Closing],
    onDetach: undefined,
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("radio", { name: "Related" })
    ).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("radio", { name: "Closes issue" })
    ).toBeChecked();
    await userEvent.click(
      canvas.getByRole("button", { name: "Attach pull request" })
    );
    await expect(args.onAttach).toHaveBeenCalled();
  },
};
