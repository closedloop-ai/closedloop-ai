import {
  ISSUE_DESIGN_ARTIFACT,
  ISSUE_DESIGN_BODY,
  ISSUE_DESIGN_PARENT,
  ISSUE_DESIGN_SCENARIOS,
  ISSUE_DESIGN_TEXT_COMMENT,
  IssueDesignState,
  issueCommentHighlights,
} from "@repo/app/issues/components/detail-design/issue-detail-design-fixtures";
import { IssueCard } from "@repo/app/issues/components/issue-card/issue-card";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

// No controls: every prop is the fixture issue or a per-story state.

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Issue Card",
  component: IssueCard,
  tags: ["preview"],
  parameters: { controls: { disable: true } },
  args: {
    body: ISSUE_DESIGN_BODY,
    parent: null,
    sync: null,
    title: ISSUE_DESIGN_ARTIFACT.title,
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-5">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof IssueCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", {
        level: 2,
        name: ISSUE_DESIGN_ARTIFACT.title,
      })
    ).toBeVisible();
  },
};

export const WithTextComment: Story = {
  args: { highlights: issueCommentHighlights([ISSUE_DESIGN_TEXT_COMMENT]) },
  play: async ({ canvasElement }) => {
    const mark = canvasElement.querySelector("mark");
    await expect(mark?.textContent).toBe(
      issueCommentHighlights([ISSUE_DESIGN_TEXT_COMMENT])[0]
    );
  },
};

export const SubIssue: Story = {
  args: { parent: ISSUE_DESIGN_PARENT },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText("Sub-issue of", { exact: false })
    ).toBeVisible();
  },
};

export const ImportedFromGitHub: Story = {
  name: "Imported From GitHub",
  args: {
    sync: ISSUE_DESIGN_SCENARIOS[IssueDesignState.ImportedFromGitHub].sync,
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
