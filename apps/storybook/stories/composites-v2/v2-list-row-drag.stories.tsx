import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { rowsMovedByDrag } from "@repo/app/shared/lib/priority-group-drop";
import {
  type GridRowSelection,
  resolveGridRowSelection,
} from "@repo/design-system/lib/grid-table-v2-selection";
import { GridTableV2Mode } from "@repo/design-system/lib/grid-table-v2-types";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  COLUMNS,
  DATA_COLUMN_WIDTH_PX,
  type GridStoryRow,
  LEAD_COLUMN_WIDTH_PX,
} from "../grid-table-v2-story-model";
import {
  ArtifactListCaseView,
  DECISION_PLACEMENT_QUERY_DATA,
  SORTED_DOCUMENTS_BY_PRIORITY,
  SORTED_DOCUMENTS_UNGROUPED,
} from "../support/list-row-drag-artifact-fixtures";
import {
  artifactMatrixCell,
  expectRowBands,
  expectUngroupedRows,
  HandleMatrixStage,
  HandleState,
  showHandleMatrixCell,
} from "../support/list-row-drag-handle-matrix";
import {
  dragOntoRow,
  findRowDragHandle,
  findStoryGridRowById,
  ROW_DRAG_CAPABILITIES,
  ROW_DRAG_ROWS,
  ROW_WITHOUT_DROP,
  RowDragCapability,
  type RowDragMove,
  rangeDragAcrossRows,
  rowDragHandle,
  selectedStoryRowIds,
  storyGridRowById,
} from "../support/list-row-drag-story-fixtures";

type ListRowDragStoryArgs = {
  capability: RowDragCapability;
  initialSelectedIds: readonly string[];
  onMove: RowDragMove;
};

const rowMoves = fn<RowDragMove>();

const meta = {
  title: "Composites/Shared/Artifact List/List Row Drag",
  component: ProductGridTableV2,
  tags: ["stable", "autodocs"],
  args: {
    capability: RowDragCapability.EveryRow,
    initialSelectedIds: [],
    onMove: rowMoves,
  },
  parameters: {
    layout: "fullscreen",
  },
  render: (args) => <ListRowDragGrid {...args} />,
  beforeEach: () => {
    rowMoves.mockClear();
  },
} satisfies Meta;

// No controls: each story pins one ruled drag case; the capability and selection are the case itself.

export default meta;

type Story = StoryObj<ListRowDragStoryArgs>;

const [FIRST_ROW, SECOND_ROW, THIRD_ROW, FOURTH_ROW] = ROW_DRAG_ROWS;
if (!(FIRST_ROW && SECOND_ROW && THIRD_ROW && FOURTH_ROW)) {
  throw new Error("List Row Drag needs four fixture rows");
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const source = storyGridRowById(canvasElement, FIRST_ROW.id);
    const target = storyGridRowById(canvasElement, SECOND_ROW.id);
    for (const row of ROW_DRAG_ROWS) {
      await expect(storyGridRowById(canvasElement, row.id)).not.toHaveAttribute(
        "draggable",
        "true"
      );
    }
    const handle = await findRowDragHandle(source);
    await expect(handle).toHaveAccessibleName(
      manualReorderHandleLabel(FIRST_ROW.slug)
    );
    await expect(handle).toHaveAttribute("draggable", "true");

    await expect(dragOntoRow(source, target, "after")).toBeNull();
    await expect(rowMoves).not.toHaveBeenCalled();

    await expect(dragOntoRow(handle, target, "after")).toBe("after");
    await expect(rowMoves).toHaveBeenCalledTimes(1);
    await expect(rowMoves).toHaveBeenCalledWith(
      [FIRST_ROW.id],
      SECOND_ROW.id,
      "after"
    );
  },
};

export const RangeSelectionByBodyDrag: Story = {
  play: async ({ canvasElement }) => {
    await expect(selectedStoryRowIds(canvasElement)).toEqual([]);
    await rangeDragAcrossRows(
      [FIRST_ROW, SECOND_ROW, THIRD_ROW].map((row) =>
        storyGridRowById(canvasElement, row.id)
      )
    );
    await expect(selectedStoryRowIds(canvasElement)).toEqual([
      FIRST_ROW.id,
      SECOND_ROW.id,
      THIRD_ROW.id,
    ]);
    await expect(rowMoves).not.toHaveBeenCalled();
  },
};

export const HandleVisibleWhereDropPossible: Story = {
  args: { capability: RowDragCapability.WhereDropPossible },
  play: async ({ canvasElement }) => {
    for (const row of ROW_DRAG_ROWS) {
      const handle = rowDragHandle(storyGridRowById(canvasElement, row.id));
      if (row.id === ROW_WITHOUT_DROP.id) {
        await expect(handle).toBeNull();
      } else {
        await expect(handle).toHaveAccessibleName(
          manualReorderHandleLabel(row.slug)
        );
      }
    }
    const fixed = storyGridRowById(canvasElement, ROW_WITHOUT_DROP.id);
    await expect(
      dragOntoRow(fixed, storyGridRowById(canvasElement, FIRST_ROW.id), "after")
    ).toBeNull();
    await expect(rowMoves).not.toHaveBeenCalled();
  },
};

export const HandleLiveWhileSorted: Story = {
  parameters: { appCore: { queryData: DECISION_PLACEMENT_QUERY_DATA } },
  render: () => (
    <HandleMatrixStage
      cells={LIVE_WHILE_SORTED_CELLS}
      render={(cell) => <ArtifactListCaseView list={cell.list} />}
    />
  ),
  play: async ({ canvasElement, step }) => {
    const [rowOnly, otherRow] = SORTED_DOCUMENTS_UNGROUPED.documents;
    const [banded, bandMate, otherBand] =
      SORTED_DOCUMENTS_BY_PRIORITY.documents;
    if (!(rowOnly && otherRow && banded && bandMate && otherBand)) {
      throw new Error("the sorted lists need their rows");
    }
    await step(UNGROUPED_CELL.name, async () => {
      await showHandleMatrixCell(canvasElement, UNGROUPED_CELL);
      await expectUngroupedRows(canvasElement, [rowOnly.id, otherRow.id]);
      const nestOnly = await findRowDragHandle(
        await findStoryGridRowById(canvasElement, rowOnly.id)
      );
      await expect(nestOnly).toBeEnabled();
      await expect(nestOnly).toHaveAttribute("draggable", "true");
      await userEvent.hover(nestOnly);
      await expect(
        await within(canvasElement.ownerDocument.body).findByRole("tooltip")
      ).toHaveTextContent(manualReorderHandleLabel(rowOnly.slug));
    });
    await step(BY_PRIORITY_CELL.name, async () => {
      await showHandleMatrixCell(canvasElement, BY_PRIORITY_CELL);
      await expectRowBands(canvasElement, [
        [banded.id, bandMate.id],
        [otherBand.id],
      ]);
      const live = await findRowDragHandle(
        await findStoryGridRowById(canvasElement, banded.id)
      );
      await expect(live).toBeEnabled();
      await expect(live).toHaveAttribute("draggable", "true");
    });
  },
};

export const SelectedHandleMovesSelection: Story = {
  args: { initialSelectedIds: [FIRST_ROW.id, SECOND_ROW.id] },
  play: async ({ canvasElement }) => {
    const handle = await findRowDragHandle(
      storyGridRowById(canvasElement, SECOND_ROW.id)
    );
    await expect(
      dragOntoRow(
        handle,
        storyGridRowById(canvasElement, FOURTH_ROW.id),
        "before"
      )
    ).toBe("before");
    await expect(rowMoves).toHaveBeenCalledTimes(1);
    await expect(rowMoves).toHaveBeenCalledWith(
      [FIRST_ROW.id, SECOND_ROW.id],
      FOURTH_ROW.id,
      "before"
    );
  },
};

export const UnselectedHandleMovesOnlyItself: Story = {
  args: { initialSelectedIds: [FIRST_ROW.id, SECOND_ROW.id] },
  play: async ({ canvasElement }) => {
    const handle = await findRowDragHandle(
      storyGridRowById(canvasElement, THIRD_ROW.id)
    );
    await expect(
      dragOntoRow(
        handle,
        storyGridRowById(canvasElement, FOURTH_ROW.id),
        "after"
      )
    ).toBe("after");
    await expect(rowMoves).toHaveBeenCalledTimes(1);
    await expect(rowMoves).toHaveBeenCalledWith(
      [THIRD_ROW.id],
      FOURTH_ROW.id,
      "after"
    );
    await expect(selectedStoryRowIds(canvasElement)).toEqual([
      FIRST_ROW.id,
      SECOND_ROW.id,
    ]);
  },
};

function ListRowDragGrid({
  capability = RowDragCapability.EveryRow,
  initialSelectedIds = [],
  onMove = rowMoves,
}: Partial<ListRowDragStoryArgs>) {
  const [selection, setSelection] = useState<GridRowSelection>(() => ({
    anchorId: initialSelectedIds[0] ?? null,
    selectedIds: new Set(initialSelectedIds),
  }));
  const isRowSelected = (row: GridStoryRow) =>
    selection.selectedIds.has(row.id);
  const { canDragRow } = ROW_DRAG_CAPABILITIES[capability];
  return (
    <div className="w-full overflow-x-auto">
      <ProductGridTableV2<GridStoryRow>
        columns={COLUMNS}
        enableRowRangeDrag
        getRowId={(row) => row.id}
        gridTemplateColumns={`${LEAD_COLUMN_WIDTH_PX}px repeat(${COLUMNS.length}, ${DATA_COLUMN_WIDTH_PX}px)`}
        isRowSelected={isRowSelected}
        items={[...ROW_DRAG_ROWS]}
        leadingLabel="Name"
        mode={GridTableV2Mode.Expanded}
        onRowDrop={(dragged, target, placement) =>
          onMove(
            rowsMovedByDrag(
              dragged,
              isRowSelected,
              undefined,
              ROW_DRAG_ROWS
            ).map((row) => row.id),
            target.id,
            placement
          )
        }
        onRowRangeDrag={(row, modifiers, renderedItems) =>
          setSelection((current) =>
            resolveGridRowSelection(
              current,
              row.id,
              modifiers,
              renderedItems.map((rendered) => rendered.id)
            )
          )
        }
        renderCell={(columnId, row) => storyRowValue(row, columnId)}
        renderLead={(row) => (
          <span className="block min-w-0 truncate">{`${row.slug} ${row.title}`}</span>
        )}
        rowDrag={{
          canDragRow,
          getRowLabel: (row) => row.slug,
        }}
      />
    </div>
  );
}

function storyRowValue(row: GridStoryRow, columnId: string): string | null {
  const value = Object.entries(row).find(([key]) => key === columnId)?.[1];
  return typeof value === "string" ? value : null;
}

const UNGROUPED_CELL = artifactMatrixCell(
  "ungrouped",
  SORTED_DOCUMENTS_UNGROUPED,
  HandleState.Live
);
const BY_PRIORITY_CELL = artifactMatrixCell(
  "grouped by priority",
  SORTED_DOCUMENTS_BY_PRIORITY,
  HandleState.Live
);
const LIVE_WHILE_SORTED_CELLS = [UNGROUPED_CELL, BY_PRIORITY_CELL];
