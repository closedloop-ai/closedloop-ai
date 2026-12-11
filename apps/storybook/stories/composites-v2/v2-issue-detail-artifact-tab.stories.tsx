import { ACTIVITY_QUERY_DATA } from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import {
  ISSUE_DESIGN_TEXT_COMMENT,
  IssueDesignState,
  issueCommentHighlights,
} from "@repo/app/issues/components/detail-design/issue-detail-design-fixtures";
import { ISSUE_EDIT_BAR_LABEL } from "@repo/app/issues/components/detail-design/issue-detail-design-preview";
import { IssueCanvasRegion } from "@repo/app/issues/components/detail-v2/issue-canvas-sections";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { IssueArtifactTabDemo } from "./v2-issue-detail-tabs";

const SECTION_HEADINGS = ["Sub-issues", "Branch", "Activity summary"];

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Artifact Tab",
  tags: ["preview"],
  render: () => <IssueArtifactTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { queryData: ACTIVITY_QUERY_DATA },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Done: the toolbar, then the issue's text and its three sections in order.
 * Sub-issues states each one's Status and Assignee, as every Details list does
 * (ISS-14863).
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("region", { name: "Issue toolbar" })
    ).toBeVisible();
    await expect(
      canvas.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)
    ).toEqual(SECTION_HEADINGS);
    const subIssues = within(
      canvas.getByRole("region", { name: IssueCanvasRegion.SubIssues })
    );
    await expect(subIssues.getByText("Status")).toBeVisible();
    await expect(subIssues.getByText("Assignee")).toBeVisible();
    await expect(subIssues.getByText("Unassigned")).toBeVisible();
  },
};

export const Editing: Story = {
  render: () => <IssueArtifactTabDemo editing />,
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("toolbar", { name: ISSUE_EDIT_BAR_LABEL })
    ).toBeVisible();
  },
};

export const TextComment: Story = {
  render: () => <IssueArtifactTabDemo state={IssueDesignState.TextComment} />,
  play: async ({ canvasElement }) => {
    const mark = canvasElement.querySelector("mark");
    await expect(mark?.textContent).toBe(
      issueCommentHighlights([ISSUE_DESIGN_TEXT_COMMENT])[0]
    );
  },
};

export const InProgressNoBranch: Story = {
  render: () => (
    <IssueArtifactTabDemo state={IssueDesignState.InProgressNoBranch} />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("No branch yet")
    ).toBeVisible();
  },
};

export const FutureOtherLinks: Story = {
  render: () => (
    <IssueArtifactTabDemo state={IssueDesignState.FutureOtherLinks} />
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Future state")).toBeVisible();
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
