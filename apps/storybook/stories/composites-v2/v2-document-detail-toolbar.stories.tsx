import {
  ARTIFACT_EDIT_BAR_LABEL,
  DOCUMENT_TOOLBAR_LABEL,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import { DOCUMENT_DESIGN_ARTIFACT } from "@repo/app/documents/components/detail-design/document-detail-design-fixtures";
import { DocumentDesignToolbar } from "@repo/app/documents/components/detail-design/document-detail-design-preview";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

// No controls: the toolbar has one state.

function ToolbarDemo() {
  return (
    <TooltipProvider>
      <div className="m-4 overflow-hidden rounded-lg border bg-card px-5 pt-4">
        <DocumentDesignToolbar />
      </div>
    </TooltipProvider>
  );
}

const meta = {
  title: "Composites/Artifacts/Documents/Document Detail/Toolbar",
  tags: ["preview"],
  render: () => <ToolbarDemo />,
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toolbar = canvas.getByRole("region", {
      name: DOCUMENT_TOOLBAR_LABEL,
    });
    await expect(toolbar).toHaveClass("sticky");
    await expect(
      canvas.queryByText(DOCUMENT_DESIGN_ARTIFACT.slug)
    ).not.toBeInTheDocument();
    await expect(
      within(
        canvas.getByRole("toolbar", { name: ARTIFACT_EDIT_BAR_LABEL })
      ).getByRole("button", { name: "Bold" })
    ).toBeEnabled();
    await expect(
      canvas.getByRole("button", { name: "Select version" })
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Add comment" })
    ).not.toBeInTheDocument();
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
