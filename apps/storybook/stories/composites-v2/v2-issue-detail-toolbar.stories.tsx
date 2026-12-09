import {
  ISSUE_DESIGN_ARTIFACT,
  ISSUE_DESIGN_SCENARIOS,
  IssueDesignState,
} from "@repo/app/issues/components/detail-design/issue-detail-design-fixtures";
import {
  ISSUE_EDIT_BAR_LABEL,
  IssueDesignToolbar,
} from "@repo/app/issues/components/detail-design/issue-detail-design-preview";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

// No controls: each story is one state of the toolbar.

function ToolbarDemo({
  editing = false,
  state = IssueDesignState.Default,
}: {
  editing?: boolean;
  state?: IssueDesignState;
}) {
  return (
    <TooltipProvider>
      <div className="m-4 overflow-hidden rounded-lg border bg-card px-5 pt-4">
        <IssueDesignToolbar
          editing={editing}
          scenario={ISSUE_DESIGN_SCENARIOS[state]}
        />
      </div>
    </TooltipProvider>
  );
}

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Toolbar",
  tags: ["preview"],
  render: () => <ToolbarDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toolbar = canvas.getByRole("region", { name: "Issue toolbar" });
    await expect(toolbar).toHaveClass("sticky");
    await expect(
      canvas.queryByText(ISSUE_DESIGN_ARTIFACT.slug)
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Add comment" })
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("toolbar", { name: ISSUE_EDIT_BAR_LABEL })
    ).not.toBeInTheDocument();
  },
};

export const New: Story = {
  render: () => <ToolbarDemo state={IssueDesignState.New} />,
};

export const Editing: Story = {
  render: () => <ToolbarDemo editing />,
  play: async ({ canvasElement }) => {
    const editBar = within(canvasElement).getByRole("toolbar", {
      name: ISSUE_EDIT_BAR_LABEL,
    });
    await expect(
      within(editBar).getByRole("button", { name: "Bold" })
    ).toBeEnabled();
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
