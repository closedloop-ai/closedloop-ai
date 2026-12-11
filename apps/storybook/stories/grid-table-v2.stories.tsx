import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  buildGridTableV2CardFields,
  GRID_TABLE_V2_ADD_FIELD_TRACK,
  GRID_TABLE_V2_FAVORITE_TRACK,
  GridTableV2,
  GridTableV2Card,
  type GridTableV2Column,
  type GridTableV2Group,
} from "@repo/design-system/components/ui/grid-table-v2";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import {
  TableChoiceCell,
  TableDateCell,
  TableFavoriteCell,
  TableIdentityCell,
  TableNumberCell,
  TablePersonCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import {
  COLUMN_RESIZE_KEYBOARD_STEP_PX,
  type ColumnMovePlacement,
  moveColumnPlacement,
} from "@repo/design-system/lib/column-order";
import { ColumnAlignment } from "@repo/design-system/lib/column-registry";
import {
  EMPTY_GRID_ROW_SELECTION,
  type GridRowSelection,
  type GridSelectionModifiers,
  resolveGridRowSelection,
  selectAllGridRows,
  toggleGridRowSelection,
} from "@repo/design-system/lib/grid-table-v2-selection";
import type { Meta, StoryObj } from "@storybook/react";
import { FileIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { expect, screen, userEvent, within } from "storybook/test";
import {
  clickRowCell,
  focusRowCell,
  gridTemplateTracks,
  renderedGroups,
  renderedRowIds,
  selectedRowIds,
} from "./grid-table-v2-play-helpers";
import {
  buildGroups,
  buildLongRowFixture,
  COLUMNS,
  DATA_COLUMN_WIDTH_PX,
  FIXTURE_ORDER,
  type GridStoryRow,
  LEAD_COLUMN_WIDTH_PX,
  OWNER_ASCENDING_ORDER,
  ROWS,
  sortRows,
} from "./grid-table-v2-story-model";
import { FrozenGridTableV2 } from "./support/frozen-grid-table-v2-bridges";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table V2",
  tags: ["deprecated"],
  component: GridTableV2,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2>;

export default meta;
type Story = StoryObj;

export const SortingContract: Story = {
  render: () => <GridTableV2StoryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(renderedRowIds(canvasElement)).toEqual(FIXTURE_ORDER);

    await openColumnMenu(canvas, "Owner");
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sort ascending" })
    );
    await expect(renderedRowIds(canvasElement)).toEqual(OWNER_ASCENDING_ORDER);

    await openColumnMenu(canvas, "Owner");
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sort descending" })
    );
    await expect(renderedRowIds(canvasElement)).toEqual(
      [...OWNER_ASCENDING_ORDER].reverse()
    );
  },
};

export const PointerRangeFollowsPaintedOrder: Story = {
  render: () => <GridTableV2StoryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openColumnMenu(canvas, "Owner");
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sort ascending" })
    );
    await expect(renderedRowIds(canvasElement)).toEqual(OWNER_ASCENDING_ORDER);

    clickRowCell(canvasElement, "artifact-2", "status");
    clickRowCell(canvasElement, "artifact-1", "status", { shiftKey: true });

    await expect(selectedRowIds(canvasElement)).toEqual([
      "artifact-2",
      "artifact-4",
      "artifact-1",
    ]);
  },
};

export const KeyboardMatchesPointerContract: Story = {
  render: () => <GridTableV2StoryHarness />,
  play: async ({ canvasElement }) => {
    clickRowCell(canvasElement, "artifact-1", "status");
    await userEvent.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    await expect(selectedRowIds(canvasElement)).toEqual([
      "artifact-1",
      "artifact-2",
      "artifact-3",
    ]);

    focusRowCell(canvasElement, "artifact-2", "status");
    await userEvent.keyboard("[Space]");
    await expect(selectedRowIds(canvasElement)).toEqual([
      "artifact-1",
      "artifact-3",
    ]);

    await userEvent.keyboard("{Control>}a{/Control}");
    await expect(selectedRowIds(canvasElement)).toEqual(FIXTURE_ORDER);
  },
};

export const NavigableHeaderCellsContract: Story = {
  render: () => <GridTableV2StoryHarness navigableHeaderCells />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    focusRowCell(canvasElement, "artifact-1", "status");
    await userEvent.keyboard("{ArrowUp}");

    const statusHeader = canvas.getByRole("columnheader", {
      name: STATUS_HEADER_NAME,
    });
    await expect(statusHeader).toHaveFocus();
    await expect(statusHeader).toHaveAttribute("data-grid-cell", "");

    await userEvent.keyboard("{ArrowDown}");
    await expect(statusHeader).not.toHaveFocus();
  },
};

export const GroupedNavigableHeaderCellsContract: Story = {
  render: () => (
    <GridTableV2StoryHarness initialGroupBy="status" navigableHeaderCells />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bands = renderedGroups(canvasElement);
    await expect(bands.length).toBeGreaterThan(1);
    const firstRowId = bands[0]?.rowIds[0];
    if (firstRowId === undefined) {
      throw new Error("the first band rendered no rows");
    }
    focusRowCell(canvasElement, firstRowId, "status");

    await userEvent.keyboard("{ArrowUp}");
    await expect(activeCellRole(canvasElement)).toBe("gridcell");

    await userEvent.keyboard("{ArrowUp}");
    await expect(activeCellRole(canvasElement)).toBe("columnheader");
    await expect(
      canvas
        .getAllByRole("columnheader")
        .some((cell) => cell === document.activeElement)
    ).toBe(true);
  },
};

export const RowRangeDragContract: Story = {
  render: () => <GridTableV2StoryHarness enableRowRangeDrag />,
  play: async ({ canvasElement }) => {
    const rows = Array.from(
      canvasElement.querySelectorAll<HTMLElement>("[data-grid-selectable-row]")
    );
    await expect(rows.length).toBeGreaterThan(2);
    const gridBody =
      canvasElement.querySelector<HTMLElement>("[data-grid-body]");
    await expect(gridBody).not.toBeNull();

    const rowTop = (index: number) => index * SYNTHETIC_ROW_HEIGHT_PX;
    if (rows[0]?.getBoundingClientRect().height === 0) {
      rows.forEach((row, index) => {
        row.getBoundingClientRect = () =>
          ({
            bottom: rowTop(index) + SYNTHETIC_ROW_HEIGHT_PX,
            height: SYNTHETIC_ROW_HEIGHT_PX,
            left: 0,
            right: 600,
            top: rowTop(index),
            width: 600,
            x: 0,
            y: rowTop(index),
            toJSON: () => ({}),
          }) as DOMRect;
      });
    }
    const centreOf = (index: number) =>
      Math.round(
        (rows[index]?.getBoundingClientRect().top ?? 0) +
          SYNTHETIC_ROW_HEIGHT_PX / 2
      );

    await userEvent.pointer([
      {
        coords: { clientY: centreOf(0) },
        keys: "[MouseLeft>]",
        target: rows[0] as HTMLElement,
      },
      {
        coords: { clientY: centreOf(2) },
        target: gridBody as HTMLElement,
      },
      { keys: "[/MouseLeft]", target: gridBody as HTMLElement },
    ]);

    await expect(selectedRowIds(canvasElement)).toEqual(
      FIXTURE_ORDER.slice(0, 3)
    );
  },
};

const SYNTHETIC_ROW_HEIGHT_PX = 44;

export const GroupingContract: Story = {
  render: () => <GridTableV2StoryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(renderedGroups(canvasElement)).toEqual([]);

    await openColumnMenu(canvas, "Status");
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Group" })
    );

    await expect(renderedGroups(canvasElement)).toEqual([
      { label: "In review", rowIds: ["artifact-1"] },
      { label: "Active", rowIds: ["artifact-2", "artifact-4"] },
      { label: "Draft", rowIds: ["artifact-3"] },
    ]);
  },
};

export const KeyboardResizeContract: Story = {
  render: () => <GridTableV2StoryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const leadHandle = canvas.getByRole("button", {
      name: LEAD_RESIZE_HANDLE_NAME,
    });
    leadHandle.focus();

    await userEvent.keyboard("{ArrowRight}");
    const firstStep = leadTrackPx(canvasElement);
    await userEvent.keyboard("{ArrowRight}");
    await expect(leadTrackPx(canvasElement) - firstStep).toBe(
      COLUMN_RESIZE_KEYBOARD_STEP_PX
    );

    const ownerHandle = canvas.getByRole("button", {
      name: OWNER_RESIZE_HANDLE_NAME,
    });
    ownerHandle.focus();
    const beforeOwner = gridTemplateTracks(canvasElement);
    await userEvent.keyboard("{ArrowRight}");
    const afterOwner = gridTemplateTracks(canvasElement);
    await expect(
      trackPx(afterOwner, OWNER_TRACK_INDEX) -
        trackPx(beforeOwner, OWNER_TRACK_INDEX)
    ).toBe(COLUMN_RESIZE_KEYBOARD_STEP_PX);
  },
};

export const FavoriteContract: Story = {
  render: () => <GridTableV2StoryHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const favorite = canvas.getByRole("button", {
      name: "Add Unified artifact experience to favorites",
    });
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(favorite);
    await expect(
      canvas.getByRole("button", {
        name: "Remove Unified artifact experience from favorites",
      })
    ).toHaveAttribute("aria-pressed", "true");
  },
};

export const PinnedLeadRegionContract: Story = {
  render: () => (
    <GridTableV2StoryHarness
      pinLeadColumn
      viewportWidthPx={PINNED_VIEWPORT_WIDTH_PX}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const favoriteCell = closestGridCell(
      canvas.getByRole("button", {
        name: `Add ${PINNED_ROW_TITLE} to favorites`,
      })
    );
    const identityCell = closestGridCell(canvas.getByText(PINNED_ROW_TITLE));

    await expect(favoriteCell).toHaveClass(PINNED_STICKY_CLASS);
    await expect(favoriteCell).toHaveClass(PINNED_LEFT_EDGE_CLASS);
    await expect(identityCell).toHaveClass(PINNED_STICKY_CLASS);
    await expect(identityCell).not.toHaveClass(PINNED_LEFT_EDGE_CLASS);
    await expect(identityCell.style.left).toBe(GRID_TABLE_V2_FAVORITE_TRACK);
  },
};

export const RowRangeDragWithGroupDropContract: Story = {
  render: () => (
    <GridTableV2StoryHarness
      enableRowRangeDrag
      groupDrop
      initialGroupBy="status"
    />
  ),
};

export const RowRangeDragWithoutGroupDropContract: Story = {
  render: () => (
    <GridTableV2StoryHarness enableRowRangeDrag initialGroupBy="status" />
  ),
};

function GridTableV2StoryHarness({
  alignValuesToColumn = false,
  columns = COLUMNS,
  enableRowRangeDrag = false,
  groupDrop = false,
  initialGroupBy = null,
  initialRows = ROWS,
  navigableHeaderCells = false,
  pinLeadColumn = false,
  viewportWidthPx,
  virtualizeRows = false,
}: {
  alignValuesToColumn?: boolean;
  columns?: readonly GridTableV2Column[];
  enableRowRangeDrag?: boolean;
  groupDrop?: boolean;
  initialGroupBy?: string | null;
  initialRows?: readonly GridStoryRow[];
  navigableHeaderCells?: boolean;
  pinLeadColumn?: boolean;
  viewportWidthPx?: number;
  virtualizeRows?: boolean;
} = {}) {
  const [selection, setSelection] = useState<GridRowSelection>(
    EMPTY_GRID_ROW_SELECTION
  );
  const [favoriteIds, setFavoriteIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [columnOrder, setColumnOrder] = useState(columns.map(({ id }) => id));
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(() =>
    Object.fromEntries(columns.map(({ id }) => [id, DATA_COLUMN_WIDTH_PX]))
  );
  const [leadColumnWidth, setLeadColumnWidth] = useState(LEAD_COLUMN_WIDTH_PX);
  const [sortBy, setSortBy] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [groupBy, setGroupBy] = useState<string | null>(initialGroupBy);
  const [rows, setRows] = useState<readonly GridStoryRow[]>(initialRows);

  const visibleRows = useMemo(
    () => sortRows(rows, sortBy, sortDir),
    [rows, sortBy, sortDir]
  );
  const groups = useMemo(
    () => buildGroups(visibleRows, groupBy),
    [groupBy, visibleRows]
  );
  const gridTemplateColumns = [
    GRID_TABLE_V2_FAVORITE_TRACK,
    `${leadColumnWidth}px`,
    ...columnOrder.map((id) => `${columnWidths[id]}px`),
    GRID_TABLE_V2_ADD_FIELD_TRACK,
  ].join(" ");

  const applyGroupDrop = (
    row: GridStoryRow,
    group: GridTableV2Group<GridStoryRow>
  ) =>
    setRows((current) =>
      current.map((candidate) =>
        candidate.id === row.id && groupBy !== null
          ? { ...candidate, [groupBy]: group.key }
          : candidate
      )
    );

  const selectRow = (
    row: GridStoryRow,
    event: GridSelectionModifiers,
    renderedRows: readonly GridStoryRow[]
  ) =>
    setSelection((current) =>
      resolveGridRowSelection(
        current,
        row.id,
        event,
        renderedRows.map(({ id }) => id)
      )
    );

  return (
    <div
      className="h-screen overflow-auto bg-background"
      style={
        viewportWidthPx === undefined ? undefined : { width: viewportWidthPx }
      }
    >
      <GridTableV2
        alignValuesToColumn={alignValuesToColumn}
        columnOrder={columnOrder}
        columns={columns}
        columnWidths={columnWidths}
        enableRowRangeDrag={enableRowRangeDrag}
        getRowId={(row) => row.id}
        gridTemplateColumns={gridTemplateColumns}
        groups={groups}
        headerActions={{
          getFilterContent: () => <p className="p-3 text-sm">Filter values</p>,
          onGroup: setGroupBy,
          onMove: (id, placement: ColumnMovePlacement) =>
            setColumnOrder((current) =>
              moveColumnPlacement(current, id, placement)
            ),
        }}
        isRowSelected={(row) => selection.selectedIds.has(row.id)}
        items={visibleRows}
        leadingColumnWidth={leadColumnWidth}
        leadingLabel="Artifact"
        leadingSortKey="name"
        leadingUtilityLabel="Favorite"
        navigableHeaderCells={navigableHeaderCells}
        onColumnOrderChange={setColumnOrder}
        onColumnWidthChange={(id, width) =>
          setColumnWidths((current) => ({ ...current, [id]: width }))
        }
        onGroupDrop={groupDrop ? applyGroupDrop : undefined}
        onLeadingColumnWidthChange={setLeadColumnWidth}
        onRowClick={selectRow}
        onRowKeyboardNavigate={selectRow}
        onRowRangeDrag={selectRow}
        onRowSelectionToggle={(row) =>
          setSelection((current) => toggleGridRowSelection(current, row.id))
        }
        onSelectAllRows={(rows) =>
          setSelection(selectAllGridRows(rows.map(({ id }) => id)))
        }
        onSort={(columnId, direction) => {
          setSortBy(columnId);
          setSortDir(direction);
        }}
        pinLeadColumn={pinLeadColumn}
        renderCell={renderCell}
        renderLead={(row) => (
          <TableIdentityCell
            icon={FileIcon}
            slug={row.slug}
            title={row.title}
          />
        )}
        renderLeadingUtility={(row) => (
          <TableFavoriteCell
            favorited={favoriteIds.has(row.id)}
            itemLabel={row.title}
            onFavoriteChange={(favorited) =>
              setFavoriteIds((current) => {
                const next = new Set(current);
                if (favorited) {
                  next.add(row.id);
                } else {
                  next.delete(row.id);
                }
                return next;
              })
            }
          />
        )}
        sortBy={sortBy}
        sortDir={sortDir}
        virtualizeRows={virtualizeRows}
      />
    </div>
  );
}

async function openColumnMenu(
  canvas: ReturnType<typeof within>,
  label: string
): Promise<void> {
  await userEvent.click(
    canvas.getByRole("button", { name: `${label} column options` })
  );
}

function leadTrackPx(canvasElement: HTMLElement): number {
  return trackPx(gridTemplateTracks(canvasElement), LEAD_TRACK_INDEX);
}

function trackPx(tracks: readonly string[], index: number): number {
  const track = tracks[index];
  if (track === undefined) {
    throw new Error(`grid rendered no track at index ${index}`);
  }
  return Number.parseInt(track, 10);
}

function renderCell(columnId: string, row: GridStoryRow) {
  if (columnId === "type") {
    return <TableChoiceCell label={row.type} />;
  }
  if (columnId === "status") {
    return <TableChoiceCell label={row.status} />;
  }
  if (columnId === "owner") {
    return <TablePersonCell person={{ name: row.owner }} />;
  }
  if (columnId === "updated") {
    return <TableDateCell fullValue={row.updatedAt} value={row.updated} />;
  }
  if (columnId === RUN_COLUMN_ID) {
    return <TableNumberCell value={row.runNumber} />;
  }
  if (columnId === COST_COLUMN_ID) {
    return <TableNumberCell value={row.cost} />;
  }
  return <GridEmptyValue />;
}

const LEAD_TRACK_INDEX = 1;
const OWNER_TRACK_INDEX = 4;
const LEAD_RESIZE_HANDLE_NAME = /^Resize Artifact column,.*use arrow keys$/;
const OWNER_RESIZE_HANDLE_NAME = /^Resize Owner column,.*use arrow keys$/;

export const NestedRowsContract: Story = {
  render: () => <GridTableV2NestedHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(renderedRowIds(canvasElement)).toEqual(NESTED_ROOT_ORDER);

    await userEvent.click(canvas.getByRole("button", { name: "Expand row" }));
    await expect(renderedRowIds(canvasElement)).toEqual(NESTED_EXPANDED_ORDER);
    await expect(nestedRow(canvasElement, "spec-parent")).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    await expect(nestedRow(canvasElement, "spec-child-a")).toHaveAttribute(
      "aria-level",
      "2"
    );
    await expect(nestedRow(canvasElement, "spec-child-b")).not.toHaveAttribute(
      "aria-expanded"
    );

    await userEvent.click(
      within(nestedRow(canvasElement, "spec-child-a")).getByRole("button", {
        name: "Expand row",
      })
    );
    await expect(renderedRowIds(canvasElement)).toEqual(NESTED_DEEP_ORDER);
    await expect(nestedRow(canvasElement, "spec-grandchild")).toHaveAttribute(
      "aria-level",
      "3"
    );

    await userEvent.click(
      within(nestedRow(canvasElement, "spec-parent")).getByRole("button", {
        name: "Collapse row",
      })
    );
    await expect(renderedRowIds(canvasElement)).toEqual(NESTED_ROOT_ORDER);
  },
};

type NestedStoryRow = GridStoryRow & { children?: NestedStoryRow[] };

function buildNestedRow(
  id: string,
  title: string,
  children?: NestedStoryRow[]
): NestedStoryRow {
  return {
    children,
    id,
    owner: "Ada Lovelace",
    slug: id,
    status: "In review",
    title,
    type: "Document",
    updated: "Mar 3",
    updatedAt: "2026-03-03",
  };
}

const NESTED_ROWS: readonly NestedStoryRow[] = [
  buildNestedRow("spec-parent", "Payments spec", [
    buildNestedRow("spec-child-a", "Checkout flow", [
      buildNestedRow("spec-grandchild", "3DS step-up"),
    ]),
    buildNestedRow("spec-child-b", "Refund flow"),
  ]),
  buildNestedRow("spec-standalone", "Billing runbook"),
];

const NESTED_ROOT_ORDER = ["spec-parent", "spec-standalone"];
const NESTED_EXPANDED_ORDER = [
  "spec-parent",
  "spec-child-a",
  "spec-child-b",
  "spec-standalone",
];
const NESTED_DEEP_ORDER = [
  "spec-parent",
  "spec-child-a",
  "spec-grandchild",
  "spec-child-b",
  "spec-standalone",
];

const NESTED_GRID_TEMPLATE = [
  `${LEAD_COLUMN_WIDTH_PX}px`,
  ...COLUMNS.map(() => `${DATA_COLUMN_WIDTH_PX}px`),
].join(" ");

function nestedRow(canvasElement: HTMLElement, rowId: string): HTMLElement {
  const row = canvasElement.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`grid painted no row for ${rowId}`);
  }
  return row;
}

function GridTableV2NestedHarness() {
  return (
    <GridTableV2<NestedStoryRow>
      columns={COLUMNS}
      getChildren={(row) => row.children}
      getRowId={(row) => row.id}
      gridTemplateColumns={NESTED_GRID_TEMPLATE}
      items={[...NESTED_ROWS]}
      leadingLabel="Artifact"
      renderCell={renderCell}
      renderLead={(row) => (
        <TableIdentityCell icon={FileIcon} slug={row.slug} title={row.title} />
      )}
    />
  );
}

export const NestedRowsCompactContract: Story = {
  render: () => <GridTableV2NestedCardHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(renderedCardIds(canvasElement)).toEqual(NESTED_ROOT_ORDER);

    const disclosure = canvas.getByRole("button", { name: "Expand row" });
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(disclosure);
    await expect(renderedCardIds(canvasElement)).toEqual(NESTED_EXPANDED_ORDER);
    await expect(
      canvas.getByRole("button", { name: "Collapse row" })
    ).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(canvas.getByRole("button", { name: "Collapse row" }));
    await expect(renderedCardIds(canvasElement)).toEqual(NESTED_ROOT_ORDER);
  },
};

function renderedCardIds(canvasElement: HTMLElement): string[] {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>("[data-nested-card-id]")
  ).map((card) => card.dataset.nestedCardId ?? "");
}

const NESTED_CARD_HEADER_COLUMN_IDS: ReadonlySet<string> = new Set<string>();

function GridTableV2NestedCardHarness() {
  return (
    <FrozenGridTableV2<NestedStoryRow>
      cardRender={(row, cardColumns) => (
        <div data-nested-card-id={row.id}>
          <GridTableV2Card
            fields={buildGridTableV2CardFields(
              cardColumns,
              NESTED_CARD_HEADER_COLUMN_IDS,
              renderCell,
              row
            )}
            header={
              <TableIdentityCell
                icon={FileIcon}
                slug={row.slug}
                title={row.title}
              />
            }
          />
        </div>
      )}
      columns={COLUMNS}
      getChildren={(row) => row.children}
      getRowId={(row) => row.id}
      gridTemplateColumns={NESTED_GRID_TEMPLATE}
      items={[...NESTED_ROWS]}
      leadingLabel="Artifact"
      mode="compact"
      renderCell={renderCell}
      renderLead={(row) => (
        <TableIdentityCell icon={FileIcon} slug={row.slug} title={row.title} />
      )}
    />
  );
}

const PINNED_VIEWPORT_WIDTH_PX = 720;
const PINNED_ROW_TITLE = "Unified artifact experience";

const PINNED_STICKY_CLASS = "sticky";
const PINNED_LEFT_EDGE_CLASS = "left-0";

export const EndAlignedColumnsContract: Story = {
  render: () => <GridTableV2StoryHarness columns={END_ALIGNED_COLUMNS} />,
};

export const ValueFollowsColumnAlignmentContract: Story = {
  render: () => (
    <GridTableV2StoryHarness alignValuesToColumn columns={FIGURE_COLUMNS} />
  ),
};

/**
 * ISS-12288's windowed body, at the 500-row page the Sessions list can reach.
 *
 * The harness's own `h-screen overflow-auto` wrapper is the scroller the window
 * is measured against, which is also what makes this the branch the production
 * code runs on: `GridTableV2` finds its scroller rather than being handed one,
 * so a story that mounted the grid with nothing scrolling above it would paint
 * all 500 rows and demonstrate the opt-out.
 *
 * It mounts `pinLeadColumn` and the narrowed viewport too, matching
 * `PinnedLeadRegionContract` (visual-QA review). Both are UNCONDITIONAL on
 * Sessions, so a story that windowed the body without them would be the one
 * place to look at the windowed grid and would not show the combination that
 * ships — and the sticky lead cells are the part a reader would most expect a
 * window to disturb.
 *
 * No controls: this is a fixture story, and the window is a measured layout fact
 * rather than a prop a reader toggles.
 *
 * No `play` either, for the reason the alignment stories above give — plays run
 * under jsdom in `story-sweep.test.tsx`, which has no layout engine, so the
 * scroller reports no height and the grid correctly paints every row there. An
 * assertion about the window would be trivially true in the only environment it
 * runs in. The windowing contract is pinned in
 * `packages/design-system/__tests__/grid-table-v2-virtualized-rows.test.tsx`,
 * which supplies the viewport jsdom cannot.
 */
export const VirtualizedRowsContract: Story = {
  parameters: { storySweep: { coverageMs: 6000 } },
  render: () => (
    <GridTableV2StoryHarness
      initialRows={LONG_ROWS}
      navigableHeaderCells
      pinLeadColumn
      viewportWidthPx={PINNED_VIEWPORT_WIDTH_PX}
      virtualizeRows
    />
  ),
};

const LONG_ROWS = buildLongRowFixture(500);

const RUN_COLUMN_ID = "run";
const COST_COLUMN_ID = "cost";
const FIGURE_COLUMNS: readonly GridTableV2Column[] = [
  ...COLUMNS,
  { id: RUN_COLUMN_ID, label: "Run", align: ColumnAlignment.Start },
  { id: COST_COLUMN_ID, label: "Cost" },
];

const END_ALIGNED_COLUMNS: readonly GridTableV2Column[] = COLUMNS.map(
  (column) =>
    column.id === "updated" ? { ...column, align: ColumnAlignment.End } : column
);

function closestGridCell(element: HTMLElement): HTMLElement {
  const cell = element.closest('[role="gridcell"], [role="cell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error("element is not inside a grid cell");
  }
  return cell;
}

const STATUS_HEADER_NAME = /Status/;

function activeCellRole(canvasElement: HTMLElement): string | null {
  const active = canvasElement.ownerDocument.activeElement;
  if (!(active instanceof HTMLElement)) {
    return null;
  }
  return active.closest("[data-grid-cell]")?.getAttribute("role") ?? null;
}
