import { Button } from "@repo/design-system/components/ui/button";
import { TableBulkActionBar } from "@repo/design-system/components/ui/table-bulk-action-bar";
import {
  TableBulkActionChrome,
  type TableBulkActionDescriptor,
  TableBulkActions,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { Meta, StoryObj } from "@storybook/react";
import { ArchiveIcon, StarIcon } from "lucide-react";
import { expect, fn, within } from "storybook/test";

const ROW_IDS = ["row-1", "row-2", "row-3"];
const SELECTION = { clear: fn(), retain: fn() };
const FAVORITE_LABEL = "Favorite rows";
const ARCHIVE_LABEL = "Archive rows";

const FAVORITE: TableBulkActionDescriptor = {
  icon: <StarIcon />,
  id: "favorite",
  kind: "command",
  label: FAVORITE_LABEL,
  onSelect: fn(),
  undo: TableBulkActionUndo.NotImplemented,
  railRender: () => (
    <Button aria-label={FAVORITE_LABEL} size="icon" variant="ghost">
      <StarIcon />
    </Button>
  ),
  render: () => (
    <Button className="h-8 text-xs" size="sm" variant="outline">
      <StarIcon />
      {FAVORITE_LABEL}
    </Button>
  ),
};

const ARCHIVE: TableBulkActionDescriptor = {
  icon: <ArchiveIcon />,
  id: "archive",
  kind: "command",
  label: ARCHIVE_LABEL,
  onSelect: fn(),
  undo: TableBulkActionUndo.NotImplemented,
};

const meta = {
  title: "Composites/Shared/Artifact List/Table Bulk Actions",
  component: TableBulkActions,
  tags: ["stable"],
  args: {
    actions: [FAVORITE, ARCHIVE],
    chrome: TableBulkActionChrome.Rail,
    rowIds: ROW_IDS,
    selection: SELECTION,
  },
  argTypes: {
    chrome: {
      control: "inline-radio",
      options: ["rail", "labeled"],
    },
    actions: {
      control: false,
      description:
        "Disabled because descriptors carry render functions, which a control cannot edit.",
    },
    rowIds: { control: "object" },
    selection: { control: false },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TableBulkActions>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <TableBulkActionBar
      actionLabel="3 rows selected"
      actions={<TableBulkActions {...args} />}
    />
  ),
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement);
    await expect(
      bar.getByRole("button", { name: FAVORITE_LABEL })
    ).toHaveTextContent("");
  },
};

export const Labeled: Story = {
  args: { chrome: TableBulkActionChrome.Labeled },
  render: (args) => (
    <div className="flex items-center gap-2 p-4">
      <TableBulkActions {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement);
    await expect(
      bar.getByRole("button", { name: FAVORITE_LABEL })
    ).toHaveTextContent(FAVORITE_LABEL);
  },
};
