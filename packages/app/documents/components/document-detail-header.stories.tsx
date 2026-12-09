import {
  CommentsPaneToggleButton,
  CommentsPaneToggleLabel,
} from "@repo/app/shared/components/comments/comments-pane-toggle";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { DocumentDetailActionLabel } from "../lib/document-detail-actions";
import {
  DocumentDetailHeader,
  type DocumentDetailHeaderProps,
} from "./document-detail-header";
import {
  DOCUMENT_HEADER_ORG_DOCUMENT,
  DOCUMENT_HEADER_PROJECT_DOCUMENT,
} from "./document-detail-header-fixtures";

const DocumentPlacement = {
  None: "none",
  TeamProject: "team project",
} as const;
type DocumentPlacement =
  (typeof DocumentPlacement)[keyof typeof DocumentPlacement];

type DocumentDetailHeaderStoryProps = Omit<
  DocumentDetailHeaderProps,
  "document" | "commentsToggle"
> & { commentsOpen: boolean; project: DocumentPlacement };

function DocumentDetailHeaderStory({
  project,
  commentsOpen: initialCommentsOpen,
  isViewingHistorical: initialHistorical,
  onRestoreVersion,
  ...handlers
}: DocumentDetailHeaderStoryProps) {
  const [commentsOpen, setCommentsOpen] = useState(initialCommentsOpen);
  const [isViewingHistorical, setViewingHistorical] =
    useState(initialHistorical);
  return (
    <TooltipProvider>
      <DocumentDetailHeader
        {...handlers}
        commentsToggle={
          <CommentsPaneToggleButton
            onOpenChange={setCommentsOpen}
            open={commentsOpen}
          />
        }
        document={
          project === DocumentPlacement.TeamProject
            ? DOCUMENT_HEADER_PROJECT_DOCUMENT
            : DOCUMENT_HEADER_ORG_DOCUMENT
        }
        isViewingHistorical={isViewingHistorical}
        onRestoreVersion={() => {
          onRestoreVersion();
          setViewingHistorical(false);
        }}
      />
    </TooltipProvider>
  );
}

const meta = {
  title:
    "Composites/Artifacts/Documents/Document Detail/Document Detail Header",
  component: DocumentDetailHeaderStory,
  tags: ["preview"],
  parameters: { layout: "fullscreen" },
  args: {
    project: DocumentPlacement.None,
    isViewingHistorical: false,
    commentsOpen: true,
    onExportMarkdown: fn(),
    onCopyMarkdown: fn(),
    onRestoreVersion: fn(),
    onMoveToProject: fn(),
    onDelete: fn(),
  },
  argTypes: {
    project: {
      control: "inline-radio",
      options: ["none", "team project"],
    },
    isViewingHistorical: { control: "boolean" },
    commentsOpen: { control: "boolean" },
  },
  render: (args) => (
    <DocumentDetailHeaderStory
      key={`${args.commentsOpen}-${args.isViewingHistorical}`}
      {...args}
    />
  ),
} satisfies Meta<typeof DocumentDetailHeaderStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const InProject: Story = {
  args: { project: DocumentPlacement.TeamProject },
};

export const HistoricalVersion: Story = {
  args: { isViewingHistorical: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "More options" }));
    const menu = within(canvasElement.ownerDocument.body);
    const items = await menu.findAllByRole("menuitem");
    await expect(items.map((item) => item.textContent)).toEqual([
      DocumentDetailActionLabel.ExportMarkdown,
      DocumentDetailActionLabel.CopyMarkdown,
      DocumentDetailActionLabel.RestoreVersion,
      DocumentDetailActionLabel.MoveToProject,
      DocumentDetailActionLabel.Delete,
    ]);
  },
};

export const CommentsClosed: Story = {
  args: { commentsOpen: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: CommentsPaneToggleLabel.Show })
    ).toHaveAttribute("aria-expanded", "false");
  },
};
