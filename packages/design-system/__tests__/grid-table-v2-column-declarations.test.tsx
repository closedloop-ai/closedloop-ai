import {
  GridTableV2,
  type GridTableV2Column,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  TableChangeCell,
  TableCountCell,
  TableNumberCell,
} from "@closedloop-ai/design-system/components/ui/table-cell-primitives";
import { TableGridHeaderV2 } from "@closedloop-ai/design-system/components/ui/table-grid-header-v2";
import { ColumnAlignment } from "@closedloop-ai/design-system/lib/column-registry";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MessageSquareIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string; cost: string };

const ROWS: Row[] = [{ id: "1", name: "Alpha", cost: "12" }];
const LEADING_LABEL = "Name";
const TEMPLATE = "240px 120px 90px";

const JUSTIFY_END_CLASS = "justify-end";
const AUTO_MARGIN_CLASS = "ml-auto";
const EMPTY_VALUE_TEXT = "—";
const CHANGE_ADDITIONS_TEXT = "+184";

const RESIZE_COST_HANDLE = /Resize Cost column/;
const RESIZE_ACTIONS_HANDLE = /Resize Actions column/;
const RESIZE_ROW_ACTIONS_HANDLE = /Resize Row actions column/;
const RESIZE_OVERRIDE_HANDLE = /Resize Total cost in USD column/;
const COLUMN_DRAG_TYPE = "text/x-grid-table-column";
const DROP_TARGET_CLASS = "shadow-[inset_2px_0_0_var(--primary)]";

const PLAIN_COLUMNS: GridTableV2Column[] = [
  { id: "cost", label: "Cost" },
  { id: "actions", label: "Actions" },
];

describe("GridTableV2 column ariaLabel", () => {
  it("names a blank-label columnheader, while a labelled sibling keeps its own name", () => {
    renderGrid([
      { id: "cost", label: "Cost" },
      { id: "actions", label: "", ariaLabel: "Row actions" },
    ]);

    expect(
      screen.getByRole("columnheader", { name: "Row actions" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Cost" })
    ).toBeInTheDocument();
  });

  it("leaves a blank-label column unnamed when it declares no ariaLabel", () => {
    renderGrid([
      { id: "cost", label: "Cost" },
      { id: "actions", label: "" },
    ]);

    expect(
      screen.queryByRole("columnheader", { name: "Row actions" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Cost" })
    ).toBeInTheDocument();
  });

  it("names the resize handle from the accessible name, not the blank label", () => {
    renderGrid(
      [
        { id: "cost", label: "Cost" },
        { id: "actions", label: "", ariaLabel: "Row actions" },
      ],
      { columnWidths: { cost: 120, actions: 90 }, onColumnWidthChange: () => 0 }
    );

    expect(
      screen.getByRole("button", { name: RESIZE_ROW_ACTIONS_HANDLE })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RESIZE_COST_HANDLE })
    ).toBeInTheDocument();
  });

  it("ignores ariaLabel on a column that HAS a visible label", () => {
    renderGrid([{ id: "cost", label: "Cost", ariaLabel: "Total cost in USD" }]);

    expect(
      screen.queryByRole("columnheader", { name: "Total cost in USD" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Cost" })
    ).toBeInTheDocument();
  });

  it("keeps the visible label in every control's name, not just the header", () => {
    renderGrid(
      [{ id: "cost", label: "Cost", ariaLabel: "Total cost in USD" }],
      {
        columnWidths: { cost: 120 },
        onColumnWidthChange: () => 0,
        headerActions: { onFilter: () => 0 },
      }
    );

    expect(
      screen.getByRole("button", { name: RESIZE_COST_HANDLE })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RESIZE_OVERRIDE_HANDLE })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Total cost in USD column options" })
    ).not.toBeInTheDocument();
  });

  it("names the sort control of a blank-label column", () => {
    renderGrid(
      [
        { id: "cost", label: "Cost", sortable: true },
        { id: "actions", label: "", ariaLabel: "Row actions", sortable: true },
      ],
      { onSort: () => 0, sortBy: null }
    );

    expect(
      screen.getByRole("button", { name: "Row actions" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cost" })).toBeInTheDocument();
  });
});

describe("TableGridHeaderV2 outside a grid", () => {
  it("emits no aria-label on a cell that is not a columnheader", () => {
    const { container } = render(
      <TableGridHeaderV2
        columns={[{ id: "actions", label: "", ariaLabel: "Row actions" }]}
        gridTemplateColumns={TEMPLATE}
        leadingLabel={LEADING_LABEL}
        onSort={() => 0}
        sortBy={null}
        sortDir="asc"
      />
    );

    const cell = container.querySelector('[data-column-id="actions"]');
    expect(cell).not.toBeNull();
    expect(cell?.getAttribute("role")).toBeNull();
    expect(cell?.getAttribute("aria-label")).toBeNull();
  });

  it("emits it once the same header is inside a grid", () => {
    render(
      <TableGridHeaderV2
        columns={[{ id: "actions", label: "", ariaLabel: "Row actions" }]}
        gridTemplateColumns={TEMPLATE}
        insideAriaTable
        leadingLabel={LEADING_LABEL}
        onSort={() => 0}
        sortBy={null}
        sortDir="asc"
      />
    );

    expect(
      screen.getByRole("columnheader", { name: "Row actions" })
    ).toBeInTheDocument();
  });
});

describe("GridTableV2 column align", () => {
  it("actually moves the label to the trailing edge, and not a plain sibling", () => {
    renderGrid([
      { id: "cost", label: "Cost", align: ColumnAlignment.End },
      { id: "actions", label: "Actions" },
    ]);

    expect(
      labelResolvesToEndAligned(
        screen.getByRole("columnheader", { name: "Cost" }),
        "Cost"
      )
    ).toBe(true);
    expect(
      labelResolvesToEndAligned(
        screen.getByRole("columnheader", { name: "Actions" }),
        "Actions"
      )
    ).toBe(false);
    expect(dataCell("cost")).toHaveClass(JUSTIFY_END_CLASS);
    expect(dataCell("actions")).not.toHaveClass(JUSTIFY_END_CLASS);
  });

  it("keeps the label off flex-1 when end-aligned, so the cell can move it", () => {
    renderGrid(
      [
        {
          id: "cost",
          label: "Cost",
          align: ColumnAlignment.End,
          sortable: true,
        },
      ],
      { onSort: () => 0, sortBy: null }
    );

    const header = screen.getByRole("columnheader", { name: "Cost" });
    const label = within(header).getByText("Cost");
    expect(label.classList.contains("flex-1")).toBe(false);
    expect(label.closest("button")?.classList.contains("flex-1")).toBe(false);
  });

  it("leads the sort indicator so the label lands last, on the digits' x", () => {
    renderGrid(
      [
        {
          id: "cost",
          label: "Cost",
          align: ColumnAlignment.End,
          sortable: true,
        },
      ],
      { onSort: () => 0, sortBy: "cost" }
    );

    const button = within(
      screen.getByRole("columnheader", { name: "Cost" })
    ).getByRole("button");
    const label = within(button).getByText("Cost");
    const indicator = button.querySelector("svg");
    expect(indicator).not.toBeNull();
    const inOrder = Array.from(button.querySelectorAll("svg, span"));
    expect(inOrder.indexOf(indicator as Element)).toBeLessThan(
      inOrder.indexOf(label)
    );
  });

  it("leaves both untouched for a column declaring start", () => {
    renderGrid([
      { id: "cost", label: "Cost", align: ColumnAlignment.Start },
      { id: "actions", label: "Actions" },
    ]);

    const header = screen.getByRole("columnheader", { name: "Cost" });
    expect(labelResolvesToEndAligned(header, "Cost")).toBe(false);
    expect(within(header).getByText("Cost")).toHaveClass("flex-1");
    expect(dataCell("cost")).not.toHaveClass(JUSTIFY_END_CLASS);
  });
});

describe("GridTableV2 column align over the canonical value primitives", () => {
  const figurePushesItselfRight = (columnId: string, text: string) =>
    within(dataCell(columnId))
      .getByText(text)
      .classList.contains(AUTO_MARGIN_CLASS);

  it("leaves the figure at the trailing edge under a start-aligned header while the gate is closed", () => {
    renderGrid([{ id: "cost", label: "Cost", align: ColumnAlignment.Start }]);

    expect(
      labelResolvesToEndAligned(
        screen.getByRole("columnheader", { name: "Cost" }),
        "Cost"
      )
    ).toBe(false);
    expect(figurePushesItselfRight("cost", "12")).toBe(true);
  });

  it("moves the figure to the leading edge with the gate open", () => {
    renderGrid([{ id: "cost", label: "Cost", align: ColumnAlignment.Start }], {
      alignValuesToColumn: true,
    });

    expect(figurePushesItselfRight("cost", "12")).toBe(false);
    expect(dataCell("cost")).not.toHaveClass(JUSTIFY_END_CLASS);
  });

  it("keeps an end-aligned column's figure at the trailing edge with the gate open", () => {
    renderGrid([{ id: "cost", label: "Cost", align: ColumnAlignment.End }], {
      alignValuesToColumn: true,
    });

    expect(figurePushesItselfRight("cost", "12")).toBe(true);
  });

  it("leaves a column carrying NO alignment on the primitive's own default", () => {
    renderGrid([{ id: "cost", label: "Cost" }], {
      alignValuesToColumn: true,
    });

    expect(figurePushesItselfRight("cost", "12")).toBe(true);
  });

  it("lets a cell's own alignEnd beat the column it sits in", () => {
    render(
      <GridTableV2<Row>
        alignValuesToColumn
        columns={[{ id: "cost", label: "Cost", align: ColumnAlignment.End }]}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE}
        items={ROWS}
        leadingLabel={LEADING_LABEL}
        renderCell={(columnId, row) =>
          columnId === "cost" ? (
            <TableNumberCell alignEnd={false} value={row.cost} />
          ) : null
        }
        renderLead={(row) => row.name}
      />
    );

    expect(figurePushesItselfRight("cost", "12")).toBe(false);
  });

  const renderFilledChangeBesideNumber = (align: ColumnAlignment) =>
    render(
      <GridTableV2<Row>
        alignValuesToColumn
        columns={[
          { id: "cost", label: "Cost", align },
          { id: "changes", label: "Changes", align },
        ]}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE}
        items={ROWS}
        leadingLabel={LEADING_LABEL}
        renderCell={(columnId, row) =>
          columnId === "cost" ? (
            <TableNumberCell value={row.cost} />
          ) : (
            <TableChangeCell additions={184} deletions={7} />
          )
        }
        renderLead={(row) => row.name}
      />
    );

  const changeFigureJustifiedEnd = () =>
    within(dataCell("changes"))
      .getByText(CHANGE_ADDITIONS_TEXT)
      .parentElement?.classList.contains(JUSTIFY_END_CLASS) ?? false;

  it("keeps a filled change figure on the number cell's trailing edge", () => {
    renderFilledChangeBesideNumber(ColumnAlignment.End);

    expect(figurePushesItselfRight("cost", "12")).toBe(true);
    expect(changeFigureJustifiedEnd()).toBe(true);
  });

  it("keeps a filled change figure on the number cell's leading edge", () => {
    renderFilledChangeBesideNumber(ColumnAlignment.Start);

    expect(figurePushesItselfRight("cost", "12")).toBe(false);
    expect(changeFigureJustifiedEnd()).toBe(false);
  });

  const renderCount = (
    align: ColumnAlignment,
    count: number | null,
    onClick?: () => void
  ) =>
    render(
      <GridTableV2<Row>
        alignValuesToColumn
        columns={[{ id: "comments", label: "Comments", align }]}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE}
        items={ROWS}
        leadingLabel={LEADING_LABEL}
        renderCell={() => (
          <TableCountCell
            count={count}
            icon={MessageSquareIcon}
            onClick={onClick}
          />
        )}
        renderLead={(row) => row.name}
      />
    );

  it("moves a count to the trailing edge of an end-aligned column", () => {
    renderCount(ColumnAlignment.End, 3);

    expect(
      within(dataCell("comments")).getByText("3").parentElement
    ).toHaveClass(AUTO_MARGIN_CLASS);
  });

  it("leaves a count on the leading edge of a start-aligned column", () => {
    renderCount(ColumnAlignment.Start, 3);

    expect(
      within(dataCell("comments")).getByText("3").parentElement
    ).not.toHaveClass(AUTO_MARGIN_CLASS);
  });

  it("moves a clickable count to the trailing edge of an end-aligned column", () => {
    renderCount(ColumnAlignment.End, 3, () => 0);

    expect(
      within(dataCell("comments")).getByRole("button", { name: "3 items" })
    ).toHaveClass(AUTO_MARGIN_CLASS);
  });

  it("moves an empty count's em-dash with its column", () => {
    renderCount(ColumnAlignment.End, null);

    expect(figurePushesItselfRight("comments", EMPTY_VALUE_TEXT)).toBe(true);
  });

  const renderChangeBesideNumber = (align: ColumnAlignment) =>
    render(
      <GridTableV2<Row>
        alignValuesToColumn
        columns={[
          { id: "cost", label: "Cost", align },
          { id: "changes", label: "Changes", align },
        ]}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE}
        items={ROWS}
        leadingLabel={LEADING_LABEL}
        renderCell={(columnId, row) =>
          columnId === "cost" ? (
            <TableNumberCell value={row.cost} />
          ) : (
            <TableChangeCell />
          )
        }
        renderLead={(row) => row.name}
      />
    );

  it("moves a change cell to the leading edge with the number cell beside it", () => {
    renderChangeBesideNumber(ColumnAlignment.Start);

    expect(figurePushesItselfRight("cost", "12")).toBe(false);
    expect(figurePushesItselfRight("changes", EMPTY_VALUE_TEXT)).toBe(false);
  });

  it("keeps a change cell at the trailing edge with the number cell beside it", () => {
    renderChangeBesideNumber(ColumnAlignment.End);

    expect(figurePushesItselfRight("cost", "12")).toBe(true);
    expect(figurePushesItselfRight("changes", EMPTY_VALUE_TEXT)).toBe(true);
  });
});

describe("GridTableV2 per-column movability", () => {
  it("refuses the drag surface to a column left out, and keeps it for the rest", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnOrder: ["cost", "actions"],
      onColumnOrderChange: () => 0,
      movableColumnIds: ["cost"],
    });

    expect(headerCell("actions")).toHaveAttribute("draggable", "false");
    expect(headerCell("cost")).toHaveAttribute("draggable", "true");
  });

  it("keeps every ordered column draggable when no list is declared", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnOrder: ["cost", "actions"],
      onColumnOrderChange: () => 0,
    });

    expect(headerCell("actions")).toHaveAttribute("draggable", "true");
    expect(headerCell("cost")).toHaveAttribute("draggable", "true");
  });

  it("keeps an immovable column as a DROP TARGET for the columns that do move", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnOrder: ["cost", "actions"],
      onColumnOrderChange: () => 0,
      movableColumnIds: ["cost"],
    });

    const dragOver = new Event("dragover", { bubbles: true, cancelable: true });
    Object.defineProperty(dragOver, "dataTransfer", {
      value: { types: [COLUMN_DRAG_TYPE], dropEffect: "none" },
    });
    headerCell("actions").dispatchEvent(dragOver);

    expect(dragOver.defaultPrevented).toBe(true);
  });

  it("clears the drop highlight it set when the pointer leaves a fixed column", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnOrder: ["cost", "actions"],
      onColumnOrderChange: () => 0,
      movableColumnIds: ["cost"],
    });

    fireEvent.dragEnter(headerCell("actions"), {
      dataTransfer: { types: [COLUMN_DRAG_TYPE] },
    });
    expect(headerCell("actions").className).toContain(DROP_TARGET_CLASS);

    fireEvent.dragLeave(headerCell("actions"), { relatedTarget: null });

    expect(headerCell("actions").className).not.toContain(DROP_TARGET_CLASS);
  });

  it("still renders and orders a column it will not let the user move", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnOrder: ["actions", "cost"],
      onColumnOrderChange: () => 0,
      movableColumnIds: ["cost"],
    });

    const headers = screen
      .getAllByRole("columnheader")
      .map((cell) => cell.getAttribute("data-column-id"));
    expect(headers).toContain("actions");
    expect(headers).toContain("cost");
    expect(headers.indexOf("actions")).toBeLessThan(headers.indexOf("cost"));
  });
});

describe("GridTableV2 per-column resizability", () => {
  it("grows a handle only on the declared columns", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnWidths: { cost: 120, actions: 90 },
      onColumnWidthChange: () => 0,
      resizableColumnIds: ["cost"],
    });

    expect(
      screen.getByRole("button", { name: RESIZE_COST_HANDLE })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RESIZE_ACTIONS_HANDLE })
    ).not.toBeInTheDocument();
  });

  it("falls back to every measured column when no list is declared", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnWidths: { cost: 120, actions: 90 },
      onColumnWidthChange: () => 0,
    });

    expect(
      screen.getByRole("button", { name: RESIZE_COST_HANDLE })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RESIZE_ACTIONS_HANDLE })
    ).toBeInTheDocument();
  });

  it("refuses a handle to a declared id the width map never measured", () => {
    renderGrid(PLAIN_COLUMNS, {
      columnWidths: { cost: 120 },
      onColumnWidthChange: () => 0,
      resizableColumnIds: ["cost", "actions"],
    });

    expect(
      screen.getByRole("button", { name: RESIZE_COST_HANDLE })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RESIZE_ACTIONS_HANDLE })
    ).not.toBeInTheDocument();
  });
});

function labelResolvesToEndAligned(header: HTMLElement, text: string): boolean {
  const label = within(header).getByText(text);
  let node: HTMLElement | null = label;
  let growsIntoFreeSpace = false;
  while (node && node !== header.parentElement) {
    if (node !== label && node.classList.contains(JUSTIFY_END_CLASS)) {
      return !growsIntoFreeSpace;
    }
    if (node.classList.contains("flex-1") || node.classList.contains("grow")) {
      growsIntoFreeSpace = true;
    }
    node = node.parentElement;
  }
  return false;
}

function headerCell(columnId: string): HTMLElement {
  const cell = screen
    .getAllByRole("columnheader")
    .find((element) => element.getAttribute("data-column-id") === columnId);
  if (!cell) {
    throw new Error(`no columnheader rendered for "${columnId}"`);
  }
  return cell;
}

function dataCell(columnId: string): HTMLElement {
  const cell = screen
    .getAllByRole("gridcell")
    .find((element) => element.getAttribute("data-column-id") === columnId);
  if (!cell) {
    throw new Error(`no gridcell rendered for "${columnId}"`);
  }
  return cell;
}

function renderGrid(
  columns: GridTableV2Column[],
  extra: Partial<ComponentProps<typeof GridTableV2<Row>>> = {}
) {
  render(
    <GridTableV2<Row>
      columns={columns}
      getRowId={(row) => row.id}
      gridTemplateColumns={TEMPLATE}
      items={ROWS}
      leadingLabel={LEADING_LABEL}
      renderCell={(columnId, row) =>
        columnId === "cost" ? <TableNumberCell value={row.cost} /> : null
      }
      renderLead={(row) => row.name}
      {...extra}
    />
  );
}
