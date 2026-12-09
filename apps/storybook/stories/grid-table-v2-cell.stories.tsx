// biome-ignore-all lint/a11y/useFocusableInteractive: in the APG grid pattern the roving tab stop is on the CELL, never the row — giving each `row` a tabindex would add a second tab stop and break the model this story exists to exercise.
// biome-ignore-all lint/a11y/useSemanticElements: a CSS-grid table cannot be a real <table>; `role="grid"` is the mapping `GridTableV2` itself renders.
import { GridTableV2Cell } from "@repo/design-system/components/ui/grid-table-v2-cell";
import {
  TableChoiceCell,
  TablePersonCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fireEvent, within } from "storybook/test";
import { rowCell, selectedRowIds } from "./grid-table-v2-play-helpers";

const meta = {
  title: "Primitives v1.0/Data Display/Tables/Grid Table V2 Cell",
  component: GridTableV2Cell,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2Cell>;

export default meta;

type Story = StoryObj<typeof meta>;

const STATUS_COLUMN = "status";
const OWNER_COLUMN = "owner";

const ROW_IDS = ["row-1", "row-2", "row-3"];

const ROW_OWNERS: Record<string, string> = {
  "row-1": "Pascoe Birchall",
  "row-2": "Ottilie Eastwick",
  "row-3": "Dana Wu",
};

const GRID_LABEL = "Artifacts";

const OVERFLOWING_VALUE = "Reconciliation candidate ".repeat(8).trim();

export const Default: Story = {
  args: { columnId: STATUS_COLUMN },
  render: () => <CellGridStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const grid = canvas.getByRole("grid", { name: GRID_LABEL });

    const status = rowCell(canvasElement, ROW_IDS[0], STATUS_COLUMN);
    await expect(status).toHaveAttribute("aria-colindex", "1");
    await expect(within(grid).getAllByRole("gridcell")).toHaveLength(
      ROW_IDS.length * 2
    );

    status.focus();
    await expect(status).toHaveFocus();

    fireEvent.keyDown(status, { key: "ArrowRight" });
    await expect(
      rowCell(canvasElement, ROW_IDS[0], OWNER_COLUMN)
    ).toHaveFocus();
    await expect(lastNavigatedRowId(canvasElement)).toBe(ROW_IDS[0]);

    fireEvent.keyDown(rowCell(canvasElement, ROW_IDS[0], OWNER_COLUMN), {
      key: "ArrowDown",
    });
    await expect(
      rowCell(canvasElement, ROW_IDS[1], OWNER_COLUMN)
    ).toHaveFocus();
    await expect(lastNavigatedRowId(canvasElement)).toBe(ROW_IDS[1]);

    const owner = rowCell(canvasElement, ROW_IDS[1], OWNER_COLUMN);
    await expect(fireEvent.keyDown(owner, { key: " " })).toBe(false);
    await expect(selectedRowIds(canvasElement)).toEqual([ROW_IDS[1]]);

    await expect(fireEvent.keyDown(owner, { key: "a", ctrlKey: true })).toBe(
      false
    );
    await expect(selectedRowIds(canvasElement)).toEqual(ROW_IDS);
  },
};

export const WithoutSelectionKeys: Story = {
  args: { columnId: STATUS_COLUMN },
  render: () => <CellGridStory selectable={false} />,
  play: async ({ canvasElement }) => {
    const status = rowCell(canvasElement, ROW_IDS[0], STATUS_COLUMN);
    status.focus();

    await expect(fireEvent.keyDown(status, { key: " " })).toBe(true);
    await expect(fireEvent.keyDown(status, { key: "a", ctrlKey: true })).toBe(
      true
    );
    await expect(selectedRowIds(canvasElement)).toEqual([]);

    fireEvent.keyDown(status, { key: "ArrowRight" });
    await expect(
      rowCell(canvasElement, ROW_IDS[0], OWNER_COLUMN)
    ).toHaveFocus();
  },
};

export const Overflow: Story = {
  args: { columnId: STATUS_COLUMN },
  render: () => <CellGridStory value={OVERFLOWING_VALUE} />,
  play: async ({ canvasElement }) => {
    await expect(
      rowCell(canvasElement, ROW_IDS[0], STATUS_COLUMN)
    ).toHaveTextContent(OVERFLOWING_VALUE);
  },
};

function lastNavigatedRowId(canvasElement: HTMLElement): string {
  return (
    canvasElement.querySelector<HTMLElement>("[data-navigated-row-id]")?.dataset
      .navigatedRowId ?? ""
  );
}

function CellGridStory({
  selectable = true,
  value = "Active",
}: {
  selectable?: boolean;
  value?: string;
}) {
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [navigatedRowId, setNavigatedRowId] = useState("");

  const selectionKeys = selectable
    ? {
        onSelectAllRows: () => setSelected(ROW_IDS),
        onToggleRowSelection: (rowId: string) =>
          setSelected((previous) =>
            previous.includes(rowId)
              ? previous.filter((id) => id !== rowId)
              : [...previous, rowId]
          ),
      }
    : undefined;

  return (
    <main className="min-h-screen bg-background p-8">
      <div
        className="w-full max-w-2xl overflow-hidden rounded-md border"
        data-navigated-row-id={navigatedRowId}
      >
        <div
          aria-colcount={2}
          aria-label={GRID_LABEL}
          data-grid-body
          role="grid"
        >
          {ROW_IDS.map((rowId) => (
            <div
              aria-selected={selected.includes(rowId)}
              className="grid grid-cols-2 border-b last:border-b-0"
              data-grid-row
              data-grid-row-id={rowId}
              key={rowId}
              role="row"
            >
              <GridTableV2Cell
                cellRole="gridcell"
                colIndex={1}
                columnId={STATUS_COLUMN}
                data-grid-cell
                onKeyboardNavigate={setNavigatedRowId}
                selectionKeys={selectionKeys}
                tabIndex={-1}
              >
                <TableChoiceCell label={value} />
              </GridTableV2Cell>
              <GridTableV2Cell
                cellRole="gridcell"
                colIndex={2}
                columnId={OWNER_COLUMN}
                data-grid-cell
                onKeyboardNavigate={setNavigatedRowId}
                selectionKeys={selectionKeys}
                tabIndex={-1}
              >
                <TablePersonCell person={{ name: ROW_OWNERS[rowId] }} />
              </GridTableV2Cell>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
