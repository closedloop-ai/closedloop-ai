import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  TableGridHeader,
  TableGridHeaderAlign,
  type TableGridHeaderColumn,
} from "@repo/design-system/components/ui/table-grid-header";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, screen, userEvent, within } from "storybook/test";

const LEADING_SORT_TRIGGER = "Name";

const columns: TableGridHeaderColumn[] = [
  { id: "status", label: "Status", sortable: true },
  { id: "assignee", label: "Assignee", sortable: true },
  { id: "priority", label: "Priority", sortable: true },
  { id: "updatedAt", label: "Updated", sortable: true },
];

const columnsWithTooltips: TableGridHeaderColumn[] = [
  {
    id: "status",
    label: "Status",
    sortable: true,
    tooltip: "Current lifecycle state of the row.",
  },
  { id: "assignee", label: "Assignee", sortable: true },
  {
    id: "priority",
    label: "Priority",
    tooltip: "Relative urgency; higher priority is worked first.",
  },
  { id: "updatedAt", label: "Updated", sortable: true },
];

const endAlignedColumns: TableGridHeaderColumn[] = [
  { id: "assignee", label: "Assignee", sortable: true },
  {
    id: "count",
    label: "Count",
    sortable: true,
    headerAlign: TableGridHeaderAlign.End,
  },
  {
    id: "amount",
    label: "Amount",
    sortable: true,
    tooltip: "Total spend for this row, in USD.",
    headerAlign: TableGridHeaderAlign.End,
  },
  { id: "ratio", label: "Ratio", headerAlign: TableGridHeaderAlign.End },
];

function TableGridHeaderDemo({
  initialSortBy,
  initialSortDir,
  visibleColumns,
  showSelectAll,
  allSelected,
  someSelected,
  withNameSortOptions,
}: {
  initialSortBy: string | null;
  initialSortDir: SortDirection;
  visibleColumns: TableGridHeaderColumn[];
  showSelectAll?: boolean;
  allSelected?: boolean;
  someSelected?: boolean;
  withNameSortOptions?: boolean;
}) {
  const [sortBy, setSortBy] = useState<string | null>(initialSortBy);
  const [sortDir, setSortDir] = useState<SortDirection>(initialSortDir);

  return (
    <div className="overflow-x-auto rounded-md border">
      {/* biome-ignore lint/a11y/useSemanticElements: a CSS-grid header row cannot be a real <table>; role="table" is the correct ARIA mapping and is what GridTable itself uses. */}
      <div role="table">
        <TableGridHeader
          allSelected={allSelected}
          columns={visibleColumns}
          gridTemplateColumns={`minmax(280px,1fr) repeat(${visibleColumns.length},124px)`}
          insideAriaTable
          leadingSortKey={withNameSortOptions ? undefined : "title"}
          leadingSortOptions={
            withNameSortOptions
              ? [
                  { key: "title", label: "Name" },
                  { key: "slug", label: "Slug" },
                  { key: "updatedAt", label: "Last updated" },
                ]
              : undefined
          }
          onClearSort={() => setSortBy(null)}
          onSelectAll={() => undefined}
          onSort={(column, direction) => {
            setSortBy(column);
            setSortDir(direction);
          }}
          showSelectAll={showSelectAll}
          someSelected={someSelected}
          sortBy={sortBy}
          sortDir={sortDir}
        />
      </div>
    </div>
  );
}

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Grid Header",
  component: TableGridHeaderDemo,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "padded",
  },
  args: {
    initialSortBy: "updatedAt",
    initialSortDir: "desc",
    visibleColumns: columns,
    showSelectAll: true,
    allSelected: false,
    someSelected: true,
    withNameSortOptions: true,
  },
  argTypes: {
    initialSortDir: {
      control: { type: "inline-radio" },
      options: ["asc", "desc"],
    },
  },
  render: (args) => (
    <TableGridHeaderDemo
      key={remountKey(args.initialSortBy, args.initialSortDir)}
      {...args}
    />
  ),
} satisfies Meta<typeof TableGridHeaderDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(dataColumnHeader(canvas, "updatedAt")).toHaveAttribute(
      "aria-sort",
      "descending"
    );
    await expect(dataColumnHeader(canvas, "status")).toHaveAttribute(
      "aria-sort",
      "none"
    );

    await userEvent.click(canvas.getByRole("button", { name: "Status" }));
    await expect(dataColumnHeader(canvas, "status")).toHaveAttribute(
      "aria-sort",
      "descending"
    );

    await expect(dataColumnHeader(canvas, "updatedAt")).toHaveAttribute(
      "aria-sort",
      "none"
    );

    await userEvent.click(canvas.getByRole("button", { name: "Status" }));
    await expect(dataColumnHeader(canvas, "status")).toHaveAttribute(
      "aria-sort",
      "ascending"
    );
  },
};

export const SimpleNameSort: Story = {
  args: {
    withNameSortOptions: false,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const leadHeader = () => canvas.getAllByRole("columnheader")[0];

    await userEvent.click(canvas.getByRole("button", { name: "Name" }));
    await expect(leadHeader()).toHaveAttribute("aria-sort", "descending");
    await expect(dataColumnHeader(canvas, "updatedAt")).toHaveAttribute(
      "aria-sort",
      "none"
    );

    await userEvent.click(canvas.getByRole("button", { name: "Name" }));
    await expect(leadHeader()).toHaveAttribute("aria-sort", "ascending");
  },
};

export const LeadingSortCycle: Story = {
  args: {
    initialSortBy: null,
    initialSortDir: "asc",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const leadHeader = () => canvas.getAllByRole("columnheader")[0];

    for (const expectedSort of ["ascending", "descending", "none"]) {
      await userEvent.click(
        canvas.getByRole("button", { name: LEADING_SORT_TRIGGER })
      );
      await userEvent.click(
        await screen.findByRole("menuitem", { name: "Name" })
      );
      await expect(leadHeader()).toHaveAttribute("aria-sort", expectedSort);
    }
  },
};

export const MinimalColumns: Story = {
  args: {
    visibleColumns: columns.slice(0, 2),
    showSelectAll: false,
    someSelected: false,
  },
};

export const WithColumnTooltips: Story = {
  args: {
    visibleColumns: columnsWithTooltips,
  },
};

export const EndAlignedColumns: Story = {
  args: {
    visibleColumns: endAlignedColumns,
  },
};

function dataColumnHeader(
  canvas: ReturnType<typeof within>,
  columnId: string
): Element {
  const cell = canvas
    .getByRole("row")
    .querySelector(`[data-column-id="${columnId}"]`);
  if (cell === null) {
    throw new Error(`no header cell rendered for column "${columnId}"`);
  }
  return cell;
}
