import { ROW_ACTIONS_COLUMN_ID } from "@closedloop-ai/design-system/components/ui/grid-table";
import {
  GRID_TABLE_V2_NARROW_LEADING_LABEL,
  GridTableV2,
  type GridTableV2Column,
  type GridTableV2Group,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { GRID_TABLE_V2_LONG_PRESS_MS } from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
import {
  GRID_TABLE_V2_NARROW_TEMPLATE,
  GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH,
  gridTableV2NarrowDataColumnCount,
  isGridTableV2NarrowMode,
  resolveGridTableV2Layout,
} from "@closedloop-ai/design-system/lib/grid-table-v2-responsive";
import { LEADING_COLUMN_DATA_ID } from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubContainerWidthPx } from "./fixtures/container-width";

const ACTIVE_GROUP_NAME_PATTERN = /Active/;
const ADA_GROUP_NAME_PATTERN = /Ada/;
const ARCHIVED_GROUP_NAME_PATTERN = /Archived/;
const CALCULATED_LEAD = "calc(280px + (16px + 8px) * 2)";

type Row = {
  children?: Row[];
  id: string;
  name: string;
  owner: string;
  status: string;
};

const CHILD: Row = {
  id: "1a",
  name: "Alpha child",
  owner: "Ada",
  status: "Active",
};
const ROWS: Row[] = [
  {
    children: [CHILD],
    id: "1",
    name: "Alpha",
    owner: "Ada",
    status: "Active",
  },
  { id: "2", name: "Beta", owner: "Linus", status: "Draft" },
];
const COLUMNS: GridTableV2Column[] = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
];
const GRID_TEMPLATE = "minmax(200px, 1fr) 120px 160px";

const NAME_ONLY_COLUMNS: GridTableV2Column[] = [];
const NAME_ONLY_TEMPLATE = "minmax(200px, 1fr)";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderGrid({
  groups,
  mode = "compact",
  ...props
}: {
  groups?: GridTableV2Group<Row>[];
  mode?: "auto" | "compact" | "expanded";
} & Partial<React.ComponentProps<typeof GridTableV2<Row>>> = {}) {
  return render(
    <GridTableV2<Row>
      columns={NAME_ONLY_COLUMNS}
      getChildren={(row) => row.children}
      getRowId={(row) => row.id}
      gridTemplateColumns={NAME_ONLY_TEMPLATE}
      groups={groups}
      items={groups ? [] : ROWS}
      leadingLabel="Artifact"
      mode={mode}
      renderCell={(columnId, row) => row[columnId as "owner" | "status"]}
      renderLead={(row) => <span>{row.name}</span>}
      {...props}
    />
  );
}

describe("[DT-01][DT-02][DT-05] responsive narrow-list resolution", () => {
  it("resolves compact explicitly and auto below the canonical breakpoint", () => {
    expect(isGridTableV2NarrowMode("compact", false, 0)).toBe(true);
    expect(isGridTableV2NarrowMode("auto", true, 0)).toBe(true);
    expect(isGridTableV2NarrowMode("auto", false, 0)).toBe(false);
    expect(isGridTableV2NarrowMode("expanded", true, 0)).toBe(false);
  });

  it("ISS-14200 never projects away a selected data column", () => {
    expect(isGridTableV2NarrowMode("compact", false, 2)).toBe(false);
    expect(isGridTableV2NarrowMode("auto", true, 1)).toBe(false);
  });

  it("ISS-14200 does not count the shared row-actions column as data", () => {
    const status = { id: "status" };
    const hostActions = { id: "rowActions" };
    const sharedActions = { id: ROW_ACTIONS_COLUMN_ID };
    expect(gridTableV2NarrowDataColumnCount([hostActions])).toBe(1);
    expect(gridTableV2NarrowDataColumnCount([])).toBe(0);
    // The shared actions column is never data.
    expect(gridTableV2NarrowDataColumnCount([sharedActions])).toBe(0);
    expect(gridTableV2NarrowDataColumnCount([status, sharedActions])).toBe(1);
  });

  it("removes non-name tracks, pins, and trailing chrome while retaining row utilities in the Name cell", () => {
    const narrow = resolveGridTableV2Layout({
      bodyHasLeadingUtility: true,
      columns: NAME_ONLY_COLUMNS,
      containerWidth: 400,
      foldFitWidth: 400,
      gridTemplateColumns: NAME_ONLY_TEMPLATE,
      hasTrailingTrack: true,
      headerHasLeadingUtility: true,
      isContainerMeasured: true,
      isNarrowViewport: true,
      mode: "auto",
      pinLeadColumn: true,
      snapFoldToColumns: false,
    });
    expect(narrow).toMatchObject({
      hasLeadingUtilityTrack: false,
      isNarrow: true,
      paintsBodyUtility: true,
      paintsHeaderUtility: false,
      pinsLeadColumn: false,
      renderedColumns: [],
      renderedGridTemplateColumns: GRID_TABLE_V2_NARROW_TEMPLATE,
      rendersTrailingTrack: false,
    });

    const wide = resolveGridTableV2Layout({
      bodyHasLeadingUtility: true,
      columns: COLUMNS,
      containerWidth: 900,
      foldFitWidth: 900,
      gridTemplateColumns: GRID_TEMPLATE,
      hasTrailingTrack: true,
      headerHasLeadingUtility: true,
      isContainerMeasured: true,
      isNarrowViewport: false,
      mode: "auto",
      pinLeadColumn: true,
      snapFoldToColumns: false,
    });
    expect(wide).toMatchObject({
      hasLeadingUtilityTrack: true,
      isNarrow: false,
      paintsBodyUtility: true,
      paintsHeaderUtility: true,
      pinsLeadColumn: true,
      renderedColumns: COLUMNS,
      renderedGridTemplateColumns: GRID_TEMPLATE,
      rendersTrailingTrack: true,
    });

    const narrowOnlyUtility = resolveGridTableV2Layout({
      bodyHasLeadingUtility: true,
      bodyUtilityInWide: false,
      columns: COLUMNS,
      containerWidth: 900,
      foldFitWidth: 900,
      gridTemplateColumns: GRID_TEMPLATE,
      hasTrailingTrack: false,
      headerHasLeadingUtility: false,
      isContainerMeasured: true,
      isNarrowViewport: false,
      mode: "auto",
      pinLeadColumn: true,
      snapFoldToColumns: false,
    });
    expect(narrowOnlyUtility).toMatchObject({
      hasLeadingUtilityTrack: false,
      paintsBodyUtility: false,
      pinsLeadColumn: true,
      renderedGridTemplateColumns: GRID_TEMPLATE,
    });
  });

  it.each([
    { viewport: 390, width: 390, pins: false, expected: "376px" },
    { viewport: 640, width: 625, pins: true, expected: "376px" },
    { viewport: 844, width: 572, pins: true, expected: "376px" },
    { viewport: 240, width: 240, pins: true, expected: "60px" },
  ])(
    "IL-20 resolves the identity track at viewport $viewport and pin=$pins",
    ({ viewport, width, pins, expected }) => {
      expect(
        resolveGridTableV2Layout({
          bodyHasLeadingUtility: true,
          columns: COLUMNS,
          containerWidth: width,
          foldFitWidth: width,
          gridTemplateColumns: "84px 376px 120px 160px",
          hasTrailingTrack: false,
          headerHasLeadingUtility: true,
          isContainerMeasured: true,
          isNarrowViewport: viewport <= GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH,
          mode: "auto",
          pinLeadColumn: pins,
          snapFoldToColumns: false,
        })
      ).toMatchObject({
        pinsLeadColumn: pins,
        renderedGridTemplateColumns: `84px ${expected} 120px 160px`,
      });
    }
  );
});

describe("[DT-02][DT-03][DT-04] canonical one-column projection", () => {
  it("renders Name and identity cells only and allows containment", () => {
    renderGrid();

    const grid = screen.getByRole("treegrid");
    expect(grid).toHaveAttribute("aria-colcount", "1");
    expect(grid).toHaveClass("w-full", "min-w-0");
    expect(grid).not.toHaveClass("min-w-fit");
    expect(screen.getAllByRole("columnheader")).toHaveLength(1);
    expect(screen.getByRole("columnheader")).toHaveTextContent(
      GRID_TABLE_V2_NARROW_LEADING_LABEL
    );
    expect(screen.queryByText("Status")).toBeNull();
    expect(screen.queryByText("Owner")).toBeNull();
    expect(screen.queryByText("retired card Alpha")).toBeNull();

    for (const row of ROWS) {
      const rendered = document.querySelector<HTMLElement>(
        `[data-grid-row-id="${row.id}"]`
      );
      if (!rendered) {
        throw new Error(`Missing grid row ${row.id}`);
      }
      expect(within(rendered).getAllByRole("gridcell")).toHaveLength(1);
      expect(rendered).toHaveStyle({
        gridTemplateColumns: GRID_TABLE_V2_NARROW_TEMPLATE,
      });
    }
  });

  it("keeps favorite and select-all controls reachable inside the single Name column", () => {
    const onFavorite = vi.fn();
    const onRowSelectionToggle = vi.fn();
    const onSelectAll = vi.fn();
    renderGrid({
      isRowSelected: (row) => row.id === ROWS[0]?.id,
      leadingUtilityHeader: <span>Favorite</span>,
      onRowSelectionToggle,
      onSelectAll,
      renderLeadingUtility: (row) => (
        <button onClick={() => onFavorite(row.id)} type="button">
          {`Favorite ${row.name}`}
        </button>
      ),
      showSelectAll: true,
    });

    expect(screen.getAllByRole("columnheader")).toHaveLength(1);
    expect(screen.getByRole("columnheader")).toHaveTextContent(
      GRID_TABLE_V2_NARROW_LEADING_LABEL
    );
    expect(screen.getAllByRole("gridcell")).not.toHaveLength(0);
    expect(screen.getByRole("checkbox", { name: "Deselect row" })).toHaveClass(
      "size-6"
    );

    fireEvent.click(screen.getByRole("button", { name: "Favorite Alpha" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Deselect row" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));

    expect(onFavorite).toHaveBeenCalledWith(ROWS[0]?.id);
    expect(onRowSelectionToggle).toHaveBeenCalledWith(ROWS[0]);
    expect(onSelectAll).toHaveBeenCalledWith(true);
  });

  it("routes a coarse touch hold through narrow-row selection exactly once", () => {
    vi.useFakeTimers();
    const onRowClick = vi.fn();
    const onRowSelectionToggle = vi.fn();
    renderGrid({ onRowClick, onRowSelectionToggle });

    const row = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${ROWS[0]?.id}"]`
    );
    if (!row) {
      throw new Error("Missing coarse-pointer row");
    }
    fireEvent.pointerDown(row, {
      clientX: 8,
      clientY: 8,
      pointerId: 1,
      pointerType: "touch",
    });
    act(() => vi.advanceTimersByTime(GRID_TABLE_V2_LONG_PRESS_MS));
    fireEvent.pointerUp(row, { pointerId: 1, pointerType: "touch" });
    fireEvent.click(row);

    expect(onRowSelectionToggle).toHaveBeenCalledTimes(1);
    expect(onRowSelectionToggle).toHaveBeenCalledWith(ROWS[0]);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("ISS-14200 keeps every selected column reachable below the breakpoint", () => {
    stubNarrowViewport(true);
    renderGrid({
      columns: COLUMNS,
      gridTemplateColumns: GRID_TEMPLATE,
      mode: "auto",
    });

    const grid = screen.getByRole("treegrid");
    expect(grid).toHaveAttribute("aria-colcount", "3");
    expect(grid).toHaveClass("min-w-fit");
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Owner" })).toBeVisible();
    expect(screen.getByText("Ada")).toBeVisible();
  });

  it.each([
    { lead: "minmax(376px, 1fr)", cap: "194px", mode: "auto" },
    {
      lead: `minmax(${CALCULATED_LEAD}, 1fr)`,
      cap: `minmax(min(${CALCULATED_LEAD}, 194px), 194px)`,
      mode: "auto",
    },
    {
      lead: CALCULATED_LEAD,
      cap: `min(${CALCULATED_LEAD}, 194px)`,
      mode: "expanded",
    },
  ] as const)(
    "ISS-14493 IL-20 caps the pinned Name track $lead on both header and rows",
    ({ lead, cap, mode }) => {
      stubNarrowViewport(true);
      const onLeadingColumnWidthChange = vi.fn();
      const restoreWidth = stubContainerWidthPx(390);
      try {
        renderGrid({
          columns: COLUMNS,
          gridTemplateColumns: `84px ${lead} 120px 160px`,
          leadingColumnWidth: 376,
          mode,
          onLeadingColumnWidthChange,
          pinLeadColumn: true,
          renderLeadingUtility: () => <span>Favorite</span>,
          renderLeadingUtilityInWide: true,
        });
        const header = screen.getByRole("columnheader", { name: "Artifact" });
        const row = screen.getByText("Alpha").closest("[data-grid-row]");
        const template = `84px ${cap} 120px 160px`;

        expect(header).toHaveClass("sticky");
        const trackStyle = expect.stringContaining(
          `grid-template-columns: ${template};`
        );
        expect(header.closest('[role="row"]')).toHaveAttribute(
          "style",
          trackStyle
        );
        expect(row).toHaveAttribute("style", trackStyle);
        expect(onLeadingColumnWidthChange).not.toHaveBeenCalled();
        expect(
          screen.getByRole("columnheader", { name: "Status" })
        ).toBeVisible();
      } finally {
        restoreWidth();
      }
    }
  );

  it.each([
    { narrow: true, track: "minmax(376px, 1fr)", rendered: 194, startsAt: 194 },
    {
      narrow: true,
      track: "calc(140px + (16px + 8px) * 2)",
      rendered: 188,
      startsAt: 188,
    },
    {
      narrow: false,
      track: "minmax(376px, 1fr)",
      rendered: 400,
      startsAt: 376,
    },
  ])(
    "announces the lead width and starts a drag from $startsAt px",
    ({ narrow, track, rendered, startsAt }) => {
      stubNarrowViewport(narrow);
      const restoreWidth = stubContainerWidthPx(390);
      const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
      rect.mockImplementation(function (this: HTMLElement) {
        const width =
          this.dataset.columnId === LEADING_COLUMN_DATA_ID ? rendered : 0;
        return new DOMRect(0, 0, width, 0);
      });
      try {
        const onLeadingColumnWidthChange = vi.fn();
        renderGrid({
          columns: COLUMNS,
          gridTemplateColumns: `84px ${track} 120px 160px`,
          leadingColumnWidth: 376,
          onLeadingColumnWidthChange,
          pinLeadColumn: true,
          renderLeadingUtility: () => <span>Favorite</span>,
          renderLeadingUtilityInWide: true,
        });
        const handle = within(
          screen.getByRole("columnheader", { name: "Artifact" })
        ).getByRole("button");
        expect
          .soft(handle)
          .toHaveAccessibleName(
            `Resize Artifact column, ${startsAt} pixels wide, use arrow keys`
          );

        fireEvent.pointerDown(handle, {
          button: 0,
          clientX: 300,
          pointerId: 1,
        });
        fireEvent.pointerUp(handle, { pointerId: 1 });
        expect(onLeadingColumnWidthChange).toHaveBeenLastCalledWith(376);

        fireEvent.pointerDown(handle, {
          button: 0,
          clientX: 300,
          pointerId: 1,
        });
        fireEvent.pointerMove(handle, { clientX: 280, pointerId: 1 });
        fireEvent.pointerUp(handle, { pointerId: 1 });
        expect(onLeadingColumnWidthChange).toHaveBeenLastCalledWith(
          startsAt - 20
        );
      } finally {
        rect.mockRestore();
        restoreWidth();
      }
    }
  );

  it("preserves the full column lattice outside the narrow viewport", () => {
    stubNarrowViewport(false);
    renderGrid({
      columns: COLUMNS,
      gridTemplateColumns: GRID_TEMPLATE,
      mode: "auto",
    });

    const grid = screen.getByRole("treegrid");
    expect(grid).toHaveAttribute("aria-colcount", "3");
    expect(grid).toHaveClass("min-w-fit");
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
    expect(
      screen.getByRole("columnheader", { name: "Artifact" })
    ).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Owner" })).toBeVisible();
    expect(screen.getByText("Ada")).toBeVisible();
  });
});

describe("ISS-14493 IL-3 one-column row insets", () => {
  function leadCell(id: string): HTMLElement {
    const cell = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${id}"] [data-grid-lead-cell]`
    );
    if (!cell) {
      throw new Error(`Missing lead cell ${id}`);
    }
    return cell;
  }

  it("pads the one-column row 16px on both sides", () => {
    renderGrid();
    const id = ROWS[0]?.id ?? "";
    expect(leadCell(id)).toHaveClass("pl-4", "pr-4");
    expect(leadCell(id)).not.toHaveClass("pr-3");
  });

  it("keeps the column layout's 12px right padding", () => {
    stubNarrowViewport(false);
    renderGrid({
      columns: COLUMNS,
      gridTemplateColumns: GRID_TEMPLATE,
      mode: "auto",
    });
    const id = ROWS[0]?.id ?? "";
    expect(leadCell(id)).toHaveClass("pl-4", "pr-3");
    expect(leadCell(id)).not.toHaveClass("pr-4");
  });
});

describe("[DT-07][DT-08][DT-09] shared grouped, tree, and after-row mechanics", () => {
  it("keeps nested and empty group headers full-width and independently collapsible", () => {
    const first = ROWS[0];
    const second = ROWS[1];
    if (!(first && second)) {
      throw new Error("Expected grouped fixture rows");
    }
    renderGrid({
      groups: [
        {
          items: ROWS,
          key: "active",
          label: "Active",
          subgroups: [
            { items: [first], key: "ada", label: "Ada" },
            { items: [second], key: "linus", label: "Linus" },
          ],
        },
        { items: [], key: "archived", label: "Archived" },
      ],
    });

    const active = screen.getByRole("button", {
      name: ACTIVE_GROUP_NAME_PATTERN,
    });
    const ada = screen.getByRole("button", { name: ADA_GROUP_NAME_PATTERN });
    const archived = screen.getByRole("button", {
      name: ARCHIVED_GROUP_NAME_PATTERN,
    });
    expect(active.closest('[role="gridcell"]')).toHaveAttribute(
      "aria-colspan",
      "1"
    );
    expect(archived).toHaveTextContent("0");
    for (const rowgroup of screen.getAllByRole("rowgroup")) {
      expect(rowgroup.querySelector('[role="rowgroup"]')).toBeNull();
      expect(rowgroup.querySelector('[role="row"]')).not.toBeNull();
    }
    fireEvent.click(ada);
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.getByText("Beta")).toBeVisible();
  });

  it("preserves tree disclosure and every after-row slot in the narrow projection", () => {
    const grouped = renderGrid({
      defaultExpandedRowIds: [ROWS[0]?.id ?? ""],
      renderAfterGroup: (group) => <span>{`after group ${group.key}`}</span>,
      renderAfterItem: (row) => <span>{`after item ${row.id}`}</span>,
      groups: [{ items: ROWS, key: "all", label: "All" }],
    });

    expect(screen.getByText(CHILD.name)).toBeVisible();
    expect(screen.getByRole("button", { name: "Collapse row" })).toBeVisible();
    expect(screen.getByText("after item 1")).toBeVisible();
    expect(screen.getByText("after item 1a")).toBeVisible();
    expect(screen.getByText("after item 2")).toBeVisible();
    expect(screen.getByText("after group all")).toBeVisible();

    grouped.unmount();
    renderGrid({ renderAfterRows: <span>after all rows</span> });
    expect(screen.getByText("after all rows")).toBeVisible();
  });
});

function stubNarrowViewport(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(
      (query: string): MediaQueryList => ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => true,
        matches,
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      })
    )
  );
}

describe("[DT-12] selected population production wiring", () => {
  it("uses a hidden descendant selection so a touch tap toggles instead of activating", () => {
    const onActivate = vi.fn();
    const onToggle = vi.fn();
    renderGrid({
      groups: [{ items: ROWS, key: "root", label: "Root" }],
      isRowSelected: (row) => row.id === CHILD.id,
      onRowClick: onActivate,
      onRowSelectionToggle: onToggle,
    });
    const disclosure = screen.getByRole("button", { name: "Expand row" });
    expect(screen.queryByText(CHILD.name)).toBeNull();
    const visibleRow = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${ROWS[1]?.id}"]`
    );
    if (!visibleRow) {
      throw new Error("Missing visible row");
    }
    fireEvent.pointerDown(visibleRow, {
      pointerId: 1,
      pointerType: "touch",
    });
    fireEvent.pointerUp(visibleRow, {
      pointerId: 1,
      pointerType: "touch",
    });
    fireEvent.click(visibleRow);

    expect(disclosure).not.toHaveAttribute("aria-expanded");
    expect(
      document.querySelector(`[data-grid-row-id="${ROWS[0]?.id}"]`)
    ).toHaveAttribute("aria-expanded", "false");
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(ROWS[1]);
    expect(onActivate).not.toHaveBeenCalled();
  });
});
