import { TableBulkActionBar } from "@repo/design-system/components/ui/table-bulk-action-bar";
import {
  type TableBulkActionDescriptor,
  TableBulkActions,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { Meta, StoryObj } from "@storybook/react";
import { ArchiveIcon, StarIcon, TagIcon } from "lucide-react";
import { fn } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Bulk Actions",
  tags: ["deprecated"],
  component: TableBulkActions,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TableBulkActions>;

export default meta;
type Story = StoryObj<typeof meta>;

const ROW_IDS = ["row-1", "row-2", "row-3"];
const SELECTION = { clear: fn(), retain: fn() };

const FAVORITE: TableBulkActionDescriptor = {
  icon: <StarIcon />,
  id: "favorite",
  kind: "command",
  undo: TableBulkActionUndo.NotImplemented,
  label: "Favorite rows",
  onSelect: fn(),
  pressed: false,
};

const TAG: TableBulkActionDescriptor = {
  createOptionLabel: (query) => `Create “${query}”`,
  emptyLabel: "No matches",
  icon: <TagIcon />,
  id: "tags",
  kind: "picker",
  undo: TableBulkActionUndo.NotImplemented,
  label: "Add tag",
  onCreateOption: () => true,
  onSelect: () => true,
  options: [
    { id: "prototype", label: "Prototype" },
    { id: "sessions", label: "Sessions" },
  ],
  search: { label: "Search add tag", placeholder: "Search..." },
};

const ARCHIVE: TableBulkActionDescriptor = {
  icon: <ArchiveIcon />,
  id: "archive",
  kind: "command",
  undo: TableBulkActionUndo.NotImplemented,
  label: "Archive rows",
  onSelect: fn(),
};

export const Default: Story = {
  args: { actions: [FAVORITE, TAG], rowIds: ROW_IDS, selection: SELECTION },
  render: (args) => (
    <TableBulkActionBar
      actionLabel="3 rows selected"
      actions={<TableBulkActions {...args} />}
    />
  ),
};

export const WithAnAddedAction: Story = {
  args: {
    actions: [FAVORITE, TAG, ARCHIVE],
    rowIds: ROW_IDS,
    selection: SELECTION,
  },
  render: (args) => (
    <TableBulkActionBar
      actionLabel="3 rows selected"
      actions={<TableBulkActions {...args} />}
    />
  ),
};

export const WithAnActionInFlight: Story = {
  args: {
    actions: [{ ...FAVORITE, isPending: true }, TAG, ARCHIVE],
    rowIds: ROW_IDS,
    selection: SELECTION,
  },
  render: (args) => (
    <TableBulkActionBar
      actionLabel="3 rows selected"
      actions={<TableBulkActions {...args} />}
    />
  ),
};
