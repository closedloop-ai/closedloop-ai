import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  TableGridHeader,
  type TableGridHeaderColumn,
} from "@repo/design-system/components/ui/table-grid-header";
import type { Meta, StoryObj } from "@storybook/react";
import { useMemo, useState } from "react";
import { expect, fireEvent, userEvent, within } from "storybook/test";

const COLUMNS: TableGridHeaderColumn[] = [
  { id: "status", label: "Status", sortable: true },
  { id: "assignee", label: "Assignee", sortable: true },
  { id: "priority", label: "Priority", sortable: true },
  { id: "updatedAt", label: "Updated", sortable: true },
];

const LEAD_TRACK = "minmax(240px,1fr)";
const INITIAL_COLUMN_WIDTH_PX = 148;

function TableGridHeaderHandlesDemo({
  enhancedHeaderInteractions,
}: {
  enhancedHeaderInteractions?: boolean;
}) {
  const [sortBy, setSortBy] = useState<string | null>("updatedAt");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [columnOrder, setColumnOrder] = useState<string[]>(
    COLUMNS.map((column) => column.id)
  );
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      COLUMNS.map((column) => [column.id, INITIAL_COLUMN_WIDTH_PX])
    )
  );
  const [lastAction, setLastAction] = useState("—");

  const orderedColumns = useMemo(
    () =>
      columnOrder
        .map((id) => COLUMNS.find((column) => column.id === id))
        .filter((column): column is TableGridHeaderColumn => column != null),
    [columnOrder]
  );
  const gridTemplateColumns = [
    LEAD_TRACK,
    ...orderedColumns.map(
      (column) => `${columnWidths[column.id] ?? INITIAL_COLUMN_WIDTH_PX}px`
    ),
  ].join(" ");

  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground text-xs">
        Hover a column header for its grips. Drag the grip on the left of a
        label to reorder (or focus it and press ArrowLeft/ArrowRight); drag a
        column's right edge to resize (or focus that handle and use the arrow
        keys). Last action: <span className="font-medium">{lastAction}</span>
      </p>
      <div className="overflow-x-auto rounded-md border">
        <TableGridHeader
          columns={orderedColumns}
          enhancedHeaderInteractions={enhancedHeaderInteractions}
          gridTemplateColumns={gridTemplateColumns}
          leadingSortKey="title"
          onSort={(column, direction) => {
            setSortBy(column);
            setSortDir(direction);
          }}
          reorder={{
            columnOrder,
            onReorder: (nextOrder) => {
              setColumnOrder(nextOrder);
              setLastAction(`reordered → ${nextOrder.join(", ")}`);
            },
          }}
          resize={{
            columnIds: COLUMNS.map((column) => column.id),
            getColumnWidth: (columnId) =>
              columnWidths[columnId] ?? INITIAL_COLUMN_WIDTH_PX,
            onResize: (columnId, widthPx) => {
              setColumnWidths((previous) => ({
                ...previous,
                [columnId]: widthPx,
              }));
              setLastAction(`resized ${columnId} → ${widthPx}px`);
            },
          }}
          sortBy={sortBy}
          sortDir={sortDir}
        />
      </div>
    </div>
  );
}

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Grid Header Handles",
  component: TableGridHeaderHandlesDemo,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    enhancedHeaderInteractions: { control: "boolean" },
  },
  parameters: {
    layout: "padded",
  },
  args: {
    enhancedHeaderInteractions: false,
  },
} satisfies Meta<typeof TableGridHeaderHandlesDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const EnhancedInteractions: Story = {
  args: {
    enhancedHeaderInteractions: true,
  },
};

const REORDERED_TO_ASSIGNEE_FIRST =
  /reordered → assignee, status, priority, updatedAt/;
const REORDERED_TO_ORIGINAL_ORDER =
  /reordered → status, assignee, priority, updatedAt/;
const RESIZED_STATUS_GROWN = /resized status → 164px/;
const RESIZED_STATUS_SHRUNK = /resized status → 148px/;

export const KeyboardReorder: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const reorderHandle = () =>
      canvas.getByRole("button", {
        name: "Reorder Assignee column, use arrow keys",
      });

    reorderHandle().focus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(
      canvas.getByText(REORDERED_TO_ASSIGNEE_FIRST)
    ).toBeInTheDocument();

    reorderHandle().focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(
      canvas.getByText(REORDERED_TO_ORIGINAL_ORDER)
    ).toBeInTheDocument();
  },
};

export const KeyboardResizePreV2: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const handle = canvas.getByRole("button", {
      name: "Resize Status column, use arrow keys",
    });
    handle.focus();

    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByText(RESIZED_STATUS_GROWN)).toBeInTheDocument();

    await userEvent.keyboard("{ArrowLeft}");
    await expect(canvas.getByText(RESIZED_STATUS_SHRUNK)).toBeInTheDocument();
  },
};

export const PointerReorderDrop: Story = {
  play: async ({ canvasElement }) => {
    const dataTransfer = createColumnDataTransfer();
    fireEvent.dragStart(headerCell(canvasElement, "assignee"), {
      dataTransfer,
    });
    fireEvent.drop(headerCell(canvasElement, "status"), { dataTransfer });

    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(REORDERED_TO_ASSIGNEE_FIRST)
    ).toBeInTheDocument();
  },
};

function headerCell(canvasElement: HTMLElement, columnId: string): HTMLElement {
  const cell = canvasElement.querySelector<HTMLElement>(
    `[data-column-id="${columnId}"]`
  );
  if (!cell) {
    throw new Error(`No header cell rendered for column "${columnId}"`);
  }
  return cell;
}

function createColumnDataTransfer() {
  const entries = new Map<string, string>();
  return {
    dropEffect: "none",
    effectAllowed: "none",
    types: [] as string[],
    setData(type: string, value: string) {
      entries.set(type, value);
      this.types = Array.from(entries.keys());
    },
    getData: (type: string) => entries.get(type) ?? "",
  };
}
