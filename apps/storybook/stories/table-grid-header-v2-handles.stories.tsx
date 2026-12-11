// biome-ignore-all lint/a11y/useSemanticElements: a CSS-grid table cannot be a real <table>; `role="grid"` is the mapping the champion itself renders.
import { TableGridHeaderV2 } from "@repo/design-system/components/ui/table-grid-header-v2";
import { ColumnResizeHandle } from "@repo/design-system/components/ui/table-grid-header-v2-handles";
import {
  COLUMN_RESIZE_KEYBOARD_STEP_PX,
  MIN_COLUMN_WIDTH_PX,
} from "@repo/design-system/lib/column-order";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fireEvent, userEvent, within } from "storybook/test";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Table Grid Header V2 Handles",
  component: ColumnResizeHandle,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    columnId: { control: "text" },
    label: { control: "text" },
    resize: { table: { disable: true } },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ColumnResizeHandle>;

export default meta;

type Story = StoryObj<typeof meta>;

const COLUMN_ID = "status";
const COLUMN_LABEL = "Status";

const START_WIDTH_PX = 180;

const COLUMN_TRACK_TEST_ID = "column-track";

const REORDERABLE_COLUMN_IDS = ["owner", "status", "updated"];

const FIXED_COLUMN_ID = "actions";

const STORY_COLUMN_IDS = [...REORDERABLE_COLUMN_IDS, FIXED_COLUMN_ID];

const STATIC_RESIZE = {
  columnIds: [COLUMN_ID],
  getColumnWidth: () => START_WIDTH_PX,
  onResize: () => undefined,
};

const NAN_WIDTH_NAME = `Resize ${COLUMN_LABEL} column, NaN pixels wide, use arrow keys`;

export const KeyboardResize: Story = {
  args: { columnId: COLUMN_ID, label: COLUMN_LABEL, resize: STATIC_RESIZE },
  render: (args) => (
    <ResizeStory
      columnId={args.columnId ?? COLUMN_ID}
      label={args.label ?? COLUMN_LABEL}
      startWidth={START_WIDTH_PX}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const handle = canvas.getByRole("button", {
      name: resizeName(START_WIDTH_PX),
    });
    await userEvent.tab();
    await expect(handle).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    const grown = START_WIDTH_PX + COLUMN_RESIZE_KEYBOARD_STEP_PX;
    await expect(
      canvas.getByRole("button", { name: resizeName(grown) })
    ).toBeInTheDocument();

    await userEvent.keyboard("{ArrowLeft}");
    await expect(
      canvas.getByRole("button", { name: resizeName(START_WIDTH_PX) })
    ).toBeInTheDocument();
  },
};

export const AtMinimumWidth: Story = {
  args: { columnId: COLUMN_ID, label: COLUMN_LABEL, resize: STATIC_RESIZE },
  render: (args) => (
    <ResizeStory
      columnId={args.columnId ?? COLUMN_ID}
      label={args.label ?? COLUMN_LABEL}
      startWidth={MIN_COLUMN_WIDTH_PX}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const handle = canvas.getByRole("button", {
      name: minimumResizeName(MIN_COLUMN_WIDTH_PX),
    });
    handle.focus();

    await userEvent.keyboard("{ArrowLeft}");
    await expect(
      canvas.getByRole("button", {
        name: minimumResizeName(MIN_COLUMN_WIDTH_PX),
      })
    ).toBeInTheDocument();

    await userEvent.keyboard("{ArrowRight}");
    await expect(
      canvas.getByRole("button", {
        name: resizeName(MIN_COLUMN_WIDTH_PX + COLUMN_RESIZE_KEYBOARD_STEP_PX),
      })
    ).toBeInTheDocument();
  },
};

export const CorruptPersistedWidth: Story = {
  args: { columnId: COLUMN_ID, label: COLUMN_LABEL, resize: STATIC_RESIZE },
  render: (args) => (
    <ResizeStory
      columnId={args.columnId ?? COLUMN_ID}
      label={args.label ?? COLUMN_LABEL}
      startWidth={Number.NaN}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("button", {
        name: `Resize ${COLUMN_LABEL} column, use arrow keys`,
      })
    ).toBeInTheDocument();

    await expect(
      canvas.queryByRole("button", { name: NAN_WIDTH_NAME })
    ).toBeNull();
  },
};

export const ColumnReorderDrop: Story = {
  args: { columnId: COLUMN_ID, label: COLUMN_LABEL, resize: STATIC_RESIZE },
  render: () => <ReorderStory />,
  play: async ({ canvasElement }) => {
    await expect(renderedOrder(canvasElement)).toEqual([
      "owner",
      "status",
      "updated",
      FIXED_COLUMN_ID,
    ]);

    dragColumn(canvasElement, "updated", "owner");
    await expect(renderedOrder(canvasElement)).toEqual([
      "updated",
      "owner",
      "status",
      FIXED_COLUMN_ID,
    ]);

    fireEvent.drop(headerCell(canvasElement, "owner"), {
      dataTransfer: createColumnDataTransfer(),
    });
    await expect(renderedOrder(canvasElement)).toEqual([
      "updated",
      "owner",
      "status",
      FIXED_COLUMN_ID,
    ]);

    dragColumn(canvasElement, "owner", "owner");
    await expect(renderedOrder(canvasElement)).toEqual([
      "updated",
      "owner",
      "status",
      FIXED_COLUMN_ID,
    ]);

    await expect(headerCell(canvasElement, FIXED_COLUMN_ID)).toHaveAttribute(
      "draggable",
      "false"
    );
    dragColumn(canvasElement, "owner", FIXED_COLUMN_ID);
    await expect(renderedOrder(canvasElement)).toEqual([
      "updated",
      "owner",
      "status",
      FIXED_COLUMN_ID,
    ]);
  },
};

function resizeName(widthPx: number): string {
  return `Resize ${COLUMN_LABEL} column, ${widthPx} pixels wide, use arrow keys`;
}

function minimumResizeName(widthPx: number): string {
  return `Resize ${COLUMN_LABEL} column, ${widthPx} pixels wide, minimum, use arrow keys`;
}

function headerCell(canvasElement: HTMLElement, columnId: string): HTMLElement {
  const cell = canvasElement.querySelector<HTMLElement>(
    `[data-column-id="${columnId}"]`
  );
  if (!cell) {
    throw new Error(`No header cell rendered for column "${columnId}"`);
  }
  return cell;
}

function dragColumn(
  canvasElement: HTMLElement,
  fromColumnId: string,
  toColumnId: string
): void {
  const dataTransfer = createColumnDataTransfer();
  fireEvent.dragStart(headerCell(canvasElement, fromColumnId), {
    dataTransfer,
  });
  fireEvent.drop(headerCell(canvasElement, toColumnId), { dataTransfer });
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

function renderedOrder(canvasElement: HTMLElement): string[] {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>("[data-column-id]")
  )
    .map((header) => header.dataset.columnId ?? "")
    .filter((columnId) => STORY_COLUMN_IDS.includes(columnId));
}

function ResizeStory({
  columnId,
  label,
  startWidth,
}: {
  columnId: string;
  label: string;
  startWidth: number;
}) {
  const [width, setWidth] = useState(startWidth);

  return (
    <main className="min-h-screen bg-background p-8">
      <div
        className="relative flex h-9 items-center border-b px-3 font-medium text-sm"
        data-testid={COLUMN_TRACK_TEST_ID}
        style={{ width: Number.isFinite(width) ? `${width}px` : undefined }}
      >
        <span className="truncate">{label}</span>
        <ColumnResizeHandle
          columnId={columnId}
          label={label}
          resize={{
            columnIds: [columnId],
            getColumnWidth: () => width,
            onResize: (_columnId, widthPx) => setWidth(widthPx),
          }}
        />
      </div>
    </main>
  );
}

function ReorderStory() {
  const [columnOrder, setColumnOrder] = useState(REORDERABLE_COLUMN_IDS);
  const columns = [
    ...columnOrder.map((id) => ({ id, label: id, sortable: true })),
    { id: FIXED_COLUMN_ID, label: "Actions" },
  ];

  return (
    <main className="min-h-screen bg-background p-8">
      <div
        aria-colcount={columns.length + 1}
        aria-label="Artifacts"
        className="overflow-hidden rounded-md border"
        role="grid"
      >
        <TableGridHeaderV2
          columns={columns}
          gridTemplateColumns={`200px repeat(${columns.length}, 160px)`}
          insideAriaTable
          onSort={() => undefined}
          reorder={{ columnOrder, onReorder: setColumnOrder }}
          sortBy={null}
          sortDir="asc"
        />
      </div>
    </main>
  );
}
