import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import type {
  GridTableV2Column,
  GridTableV2Group,
  GridTableV2Mode,
} from "@repo/design-system/components/ui/grid-table-v2";
import { TableNumberCell } from "@repo/design-system/components/ui/table-cell-primitives";
import { ColumnAlignment } from "@repo/design-system/lib/column-registry";
import { queryGridDataRows } from "@repo/design-system/lib/grid-table-v2-row-drag";
import { fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListGridV2 } from "../sessions-list-grid-v2";
import { emptySessionsGridSelection } from "./sessions-selection.test-helpers";
import { renderWithFlags } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({ id: "ses-1", name: "agent/one" }),
  createSessionTableRowFixture({ id: "ses-2", name: "agent/two" }),
  createSessionTableRowFixture({ id: "ses-3", name: "agent/three" }),
];

const COLUMNS: readonly GridTableV2Column[] = [
  { id: "actions", label: "Actions" },
];

const ROW_HEIGHT_PX = 44;

const START_ALIGNED_NUMBER_COLUMNS: readonly GridTableV2Column[] = [
  { id: "actions", label: "Actions", align: ColumnAlignment.Start },
];
const NUMBER_CELL_TEXT = "12";
const AUTO_MARGIN_CLASS = "ml-auto";

function renderGrid({
  columns = COLUMNS,
  enabledFlags,
  hasSelectionModel = true,
  groups,
  mode = "expanded",
  onRowSelection = () => undefined,
  renderCell = () => null,
}: {
  columns?: readonly GridTableV2Column[];
  enabledFlags: readonly string[];
  hasSelectionModel?: boolean;
  groups?: readonly GridTableV2Group<SessionTableRow>[];
  mode?: GridTableV2Mode;
  onRowSelection?: (row: SessionTableRow, event: unknown) => void;
  renderCell?: (columnId: string, row: SessionTableRow) => ReactNode;
}) {
  stubContainerWidthPx(1400);
  return renderWithFlags(
    <SessionsListGridV2
      columnOrder={columns.map((column) => column.id)}
      columns={columns}
      columnWidths={{ actions: 160 }}
      gridTemplateColumns="240px 160px"
      groups={groups}
      headerActions={{
        getFilterContent: () => null,
        onGroup: () => undefined,
      }}
      items={ROWS}
      leadingColumnWidth={240}
      mode={mode}
      onColumnWidthChange={() => undefined}
      onLeadingColumnWidthChange={() => undefined}
      onSort={() => undefined}
      renderCell={renderCell}
      renderLead={(row) => <span>{row.name}</span>}
      selection={
        hasSelectionModel
          ? {
              ...emptySessionsGridSelection(onRowSelection),
            }
          : undefined
      }
      showGroupCounts={false}
      sortBy={null}
      sortDir="asc"
    />,
    [...enabledFlags]
  );
}

function columnHeaders(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[role='columnheader']")
  );
}

function selectableRows(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-selectable-row]")
  );
}

function dataRows(): HTMLElement[] {
  return queryGridDataRows(document);
}

function stubRowGeometry(): HTMLElement[] {
  const rows = queryGridDataRows(document);
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () =>
      ({
        bottom: (index + 1) * ROW_HEIGHT_PX,
        height: ROW_HEIGHT_PX,
        left: 0,
        right: 400,
        top: index * ROW_HEIGHT_PX,
        width: 400,
        x: 0,
        y: index * ROW_HEIGHT_PX,
        toJSON: () => ({}),
      }) as DOMRect;
  });
  return rows;
}

function numberFigure(): HTMLElement {
  const figure = document.querySelector<HTMLElement>(
    "[role='gridcell'][data-column-id='actions'] span"
  );
  if (!figure) {
    throw new Error("no number cell rendered");
  }
  return figure;
}

function gridBody(): HTMLElement {
  const body = document.querySelector<HTMLElement>("[data-grid-body]");
  if (!body) {
    throw new Error("no grid body rendered");
  }
  body.setPointerCapture = () => undefined;
  body.releasePointerCapture = () => undefined;
  body.hasPointerCapture = () => false;
  return body;
}

describe("SessionsListGridV2 forwards the grid gates", () => {
  it.each(["expanded", "compact"] as const)(
    "omits header select-all in %s mode while row selection is live",
    (mode) => {
      renderGrid({
        enabledFlags: [],
        mode,
      });
      expect(screen.queryByRole("checkbox", { name: "Select all" })).toBeNull();
    }
  );

  it("omits the unavailable Tags dash from the adopted narrow identity row", () => {
    renderGrid({
      enabledFlags: [],
      mode: "compact",
    });

    expect(dataRows()).toHaveLength(ROWS.length);
    expect(dataRows()[0]).not.toHaveTextContent("—");
  });

  // ISS-14491 AC-8: gridview-adoption retired enabled, so the contract is
  // unconditional, re-stated as the ISS-10245 cases below were.
  it("mounts the pointer contract unconditionally", () => {
    renderGrid({ enabledFlags: [] });
    expect(
      document.querySelector('[data-grid-interaction-contract="pointer-hover"]')
    ).not.toBeNull();
  });

  it("makes the column headers navigable unconditionally", () => {
    renderGrid({ enabledFlags: [] });
    expect(columnHeaders().length).toBeGreaterThan(0);
    expect(
      columnHeaders().every((header) => header.hasAttribute("data-grid-cell"))
    ).toBe(true);
  });

  describe("selection capability (ISS-10528)", () => {
    it("marks rows draggable only where the host has a selection model", () => {
      const withModel = renderGrid({ enabledFlags: [] });
      expect(selectableRows()).toHaveLength(ROWS.length);
      withModel.unmount();

      renderGrid({ enabledFlags: [], hasSelectionModel: false });
      expect(selectableRows()).toHaveLength(0);
      expect(dataRows()).toHaveLength(ROWS.length);
    });
  });

  it("lets a column's leading alignment move the figure", () => {
    renderGrid({
      columns: START_ALIGNED_NUMBER_COLUMNS,
      enabledFlags: [],
      renderCell: () => <TableNumberCell value={NUMBER_CELL_TEXT} />,
    });
    expect(numberFigure().classList.contains(AUTO_MARGIN_CLASS)).toBe(false);
  });

  it("keeps grouped compatibility cards under both status flag states", () => {
    const closed = renderGrid({
      enabledFlags: [],
      groups: [{ items: [ROWS[0]], key: "active", label: "Running" }],
      mode: "compact",
    });
    expect(screen.getByText("Running")).toBeVisible();
    expect(document.querySelector("[data-grid-card-id]")).not.toBeNull();
    closed.unmount();

    renderGrid({
      enabledFlags: [],
      groups: [{ items: [ROWS[0]], key: "running", label: "Running" }],
      mode: "compact",
    });
    expect(screen.getAllByText("Running")).toHaveLength(1);
    expect(document.querySelector("[data-grid-card-id]")).not.toBeNull();
  });

  describe("drag routing (ISS-8747)", () => {
    it("routes a drag's extend through the host's own selection handler", () => {
      const activations: { id: string; shiftKey: boolean }[] = [];
      renderGrid({
        enabledFlags: [],
        onRowSelection: (row, event) => {
          activations.push({
            id: row.id,
            shiftKey: (event as { shiftKey: boolean }).shiftKey,
          });
        },
      });
      const rows = stubRowGeometry();
      const body = gridBody();

      fireEvent.pointerDown(rows[0] as HTMLElement, {
        button: 0,
        pointerId: 1,
      });
      fireEvent.pointerMove(body, {
        clientY: 2 * ROW_HEIGHT_PX + ROW_HEIGHT_PX / 2,
        pointerId: 1,
      });
      fireEvent.pointerUp(body, { pointerId: 1 });

      expect(activations).toEqual([
        { id: "ses-1", shiftKey: false },
        { id: "ses-3", shiftKey: true },
      ]);
    });
  });
});

describe("SessionsListGridV2 windowed body", () => {
  const WINDOWED_ROWS: readonly SessionTableRow[] = Array.from(
    { length: 120 },
    (_, index) =>
      createSessionTableRowFixture({
        id: `ses-win-${index}`,
        name: `agent/win-${index}`,
      })
  );
  const SCROLLER_HEIGHT_PX = 440;

  function renderInScroller(
    groups?: readonly GridTableV2Group<SessionTableRow>[]
  ): HTMLElement {
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: SCROLLER_HEIGHT_PX,
    });
    document.body.append(scroller);
    stubContainerWidthPx(1400);
    renderWithFlags(
      <SessionsListGridV2
        columnOrder={COLUMNS.map((column) => column.id)}
        columns={COLUMNS}
        columnWidths={{ actions: 160 }}
        gridTemplateColumns="240px 160px"
        groups={groups}
        headerActions={{
          getFilterContent: () => null,
          onGroup: () => undefined,
        }}
        items={groups ? [] : WINDOWED_ROWS}
        leadingColumnWidth={240}
        mode="expanded"
        onColumnWidthChange={() => undefined}
        onLeadingColumnWidthChange={() => undefined}
        onSort={() => undefined}
        renderCell={() => null}
        renderLead={(row) => <span>{row.name}</span>}
        selection={emptySessionsGridSelection()}
        showGroupCounts={false}
        sortBy={null}
        sortDir="asc"
      />,
      [],
      scroller
    );
    return scroller;
  }

  it("commits only the rows the scroller can show", () => {
    renderInScroller();

    expect(dataRows().length).toBeGreaterThan(0);
    expect(dataRows().length).toBeLessThan(WINDOWED_ROWS.length);
  });

  it("commits every row of a grouped body, which the window declines", () => {
    renderInScroller([
      { items: [...WINDOWED_ROWS], key: "band", label: "Band" },
    ]);

    expect(dataRows()).toHaveLength(WINDOWED_ROWS.length);
  });
});
