import {
  TableBulkActionBar,
  TableBulkActionButton,
  TableSelectionAnnouncer,
} from "@repo/design-system/components/ui/table-bulk-action-bar";
import type { Meta, StoryObj } from "@storybook/react";
import {
  FolderPlusIcon,
  StarIcon,
  TagIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { expect, fn, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Bulk Action Bar",
  tags: ["deprecated"],
  component: TableBulkActionBar,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TableBulkActionBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    actionLabel: "3 artifacts selected",
    actions: (
      <>
        <TableBulkActionButton label="Favorite artifacts" onClick={fn()}>
          <StarIcon />
        </TableBulkActionButton>
        <TableBulkActionButton label="Add to project" onClick={fn()}>
          <FolderPlusIcon />
        </TableBulkActionButton>
        <TableBulkActionButton label="Assign owner" onClick={fn()}>
          <UserRoundIcon />
        </TableBulkActionButton>
        <TableBulkActionButton label="Add tag" onClick={fn()}>
          <TagIcon />
        </TableBulkActionButton>
        <TableBulkActionButton label="Clear selection" onClick={fn()}>
          <XIcon />
        </TableBulkActionButton>
      </>
    ),
  },
};

export const SelectionAnnouncerWithBar: Story = {
  args: {
    actionLabel: "3 artifacts selected",
    actions: (
      <TableBulkActionButton label="Clear selection" onClick={fn()}>
        <XIcon />
      </TableBulkActionButton>
    ),
  },
  render: (args) => (
    <>
      <TableSelectionAnnouncer count={3} noun={ARTIFACT_NOUN} />
      <TableBulkActionBar {...args} />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "3 artifacts selected"
    );
    await expect(
      canvas.getByRole("toolbar", { name: "3 artifacts selected" })
    ).not.toHaveAttribute("aria-live");
  },
};

export const SelectionAnnouncerCleared: Story = {
  args: { actionLabel: "", actions: null },
  render: () => <TableSelectionAnnouncer count={0} noun={ARTIFACT_NOUN} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      "No artifacts selected"
    );
  },
};

const ARTIFACT_NOUN = { one: "artifact", other: "artifacts" } as const;
