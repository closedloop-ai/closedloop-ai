import {
  GridTable,
  GridTableCell,
  type GridTableColumn,
  type GridTableGroup,
} from "@closedloop-ai/design-system/components/ui/grid-table";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; owner: string; status: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha", owner: "ada", status: "Active" },
  { id: "2", name: "Beta", owner: "linus", status: "Done" },
];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
];

const TEMPLATE = "minmax(200px, 1fr) 160px 160px";

const ANY_OWNER_RESIZE_HANDLE = /^Resize Owner column,/;
const TEAM_A_HEADER_NAME = /Team A/;

function renderGridTable(
  overrides: Partial<React.ComponentProps<typeof GridTable<Row>>> = {}
) {
  return render(
    <GridTable<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) =>
        columnId === "owner" ? row.owner : row.status
      }
      renderLead={(row) => <span>{row.name}</span>}
      {...overrides}
    />
  );
}

function leadCellOf(rowName: string): HTMLElement {
  const cell = screen
    .getByText(rowName)
    .closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`lead cell for ${rowName} not found`);
  }
  return cell;
}

function focusCell(cell: HTMLElement): void {
  act(() => cell.focus());
}

describe("GridTable resize width resolution (columnWidths ?? {} / ?? MIN_COLUMN_WIDTH_PX)", () => {
  it("omitting columnWidths keeps resize wired but leaves no column resizable", () => {
    renderGridTable({ onColumnWidthChange: vi.fn() });

    expect(
      screen.queryByRole("button", { name: ANY_OWNER_RESIZE_HANDLE })
    ).toBeNull();
  });

  it("a column present in columnWidths with an undefined width resizes FROM the shared 60px floor", () => {
    const columnWidths: Record<string, number> = {};
    Object.defineProperty(columnWidths, "owner", {
      enumerable: true,
      value: undefined,
    });
    const onColumnWidthChange = vi.fn();

    renderGridTable({ columnWidths, onColumnWidthChange });
    const handle = screen.getByRole("button", {
      name: ANY_OWNER_RESIZE_HANDLE,
    });

    fireEvent.keyDown(handle, { key: "ArrowRight" });

    expect(onColumnWidthChange).toHaveBeenCalledWith("owner", 76);
  });
});

describe("GridTable group collapse toggles the Set membership both ways", () => {
  const GROUPS: GridTableGroup<Row>[] = [
    { key: "team-a", label: "Team A", items: ROWS },
  ];

  it("collapsing hides the group's rows and re-expanding brings them back", () => {
    renderGridTable({ groups: GROUPS });

    const header = screen.getByRole("button", { name: TEAM_A_HEADER_NAME });
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();

    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.queryByText("Beta")).toBeNull();

    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();
  });
});

describe("GridTable card-list group collapse (mode=compact)", () => {
  const GROUPS: GridTableGroup<Row>[] = [
    { key: "team-a", label: "Team A", items: [ROWS[0]] },
    { key: "team-b", label: "Team B", items: [ROWS[1]] },
  ];

  it("collapsing one group removes only that group's cards from the card list", () => {
    renderGridTable({
      cardRender: (row) => <div>{`card:${row.name}`}</div>,
      groups: GROUPS,
      mode: "compact",
    });

    expect(screen.getByText("card:Alpha")).toBeInTheDocument();
    expect(screen.getByText("card:Beta")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: TEAM_A_HEADER_NAME }));

    expect(screen.queryByText("card:Alpha")).toBeNull();
    expect(screen.getByText("card:Beta")).toBeInTheDocument();
  });
});

describe("GridTable handleCellKeyDown — Enter hands focus to the cell's control", () => {
  function renderWithButtonCell() {
    return renderGridTable({
      keyboardCellNavigation: true,
      renderCell: (columnId, row) =>
        columnId === "owner" ? (
          <button type="button">{`Edit ${row.name}`}</button>
        ) : (
          row.status
        ),
    });
  }

  it("Enter on a cell holding a control moves focus into the control", () => {
    renderWithButtonCell();
    const ownerCell = screen
      .getByRole("button", { name: "Edit Alpha" })
      .closest("[data-grid-cell]") as HTMLElement;
    focusCell(ownerCell);
    expect(document.activeElement).toBe(ownerCell);

    fireEvent.keyDown(ownerCell, { key: "Enter" });

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit Alpha" })
    );
  });
});

describe("GridTable handleCellKeyDown — navigation skip / edge / same-cell branches", () => {
  function ownerCellOf(rowName: string): HTMLElement {
    const cell = leadCellOf(rowName).parentElement?.querySelector(
      '[data-grid-cell][data-column-id="owner"]'
    );
    if (!(cell instanceof HTMLElement)) {
      throw new Error(`owner cell for ${rowName} not found`);
    }
    return cell;
  }

  it("Alt+ArrowRight is skipped by shouldSkipGridNavigation and does not move focus", () => {
    renderGridTable({ keyboardCellNavigation: true });
    const lead = leadCellOf("Alpha");
    focusCell(lead);

    fireEvent.keyDown(lead, { key: "ArrowRight", altKey: true });

    expect(document.activeElement).toBe(lead);
  });

  it("a plain ArrowRight moves focus to the next cell", () => {
    renderGridTable({ keyboardCellNavigation: true });
    const lead = leadCellOf("Alpha");
    focusCell(lead);

    fireEvent.keyDown(lead, { key: "ArrowRight" });

    expect(document.activeElement).toBe(ownerCellOf("Alpha"));
    expect(document.activeElement).not.toBe(lead);
  });

  it("ArrowLeft off the first column resolves to no cell and leaves the key unclaimed", () => {
    renderGridTable({ keyboardCellNavigation: true });
    const lead = leadCellOf("Alpha");
    focusCell(lead);

    const notDefaultPrevented = fireEvent.keyDown(lead, { key: "ArrowLeft" });

    expect(notDefaultPrevented).toBe(true);
    expect(document.activeElement).toBe(lead);
  });

  it("Home on the row's own first cell claims the key even though focus stays put", () => {
    renderGridTable({ keyboardCellNavigation: true });
    const lead = leadCellOf("Alpha");
    focusCell(lead);

    const notDefaultPrevented = fireEvent.keyDown(lead, { key: "Home" });

    expect(notDefaultPrevented).toBe(false);
    expect(document.activeElement).toBe(lead);
  });
});

describe("GridTable leading utility track — nav entry point and focus-ring class", () => {
  it("makes the utility cell (not the lead cell) the initial tab stop and gives it the nav ring class", () => {
    renderGridTable({
      keyboardCellNavigation: true,
      leadingUtilityHeader: <span>All</span>,
      renderLeadingUtility: (row) => (
        <input aria-label={`Select ${row.name}`} type="checkbox" />
      ),
    });

    const checkbox = screen.getByLabelText("Select Alpha");
    const utilityCell = checkbox.closest("[data-grid-cell]");
    if (!(utilityCell instanceof HTMLElement)) {
      throw new Error("utility cell not found");
    }

    expect(utilityCell.tabIndex).toBe(0);
    expect(leadCellOf("Alpha").tabIndex).toBe(-1);
    expect(
      document.querySelectorAll('[data-grid-cell][tabindex="0"]')
    ).toHaveLength(1);

    expect(utilityCell.className).toContain("outline-none");
    expect(utilityCell.className).toContain("focus-visible:ring-2");
  });

  it("omits the nav ring class from the utility cell when navigation is off", () => {
    renderGridTable({
      leadingUtilityHeader: <span>All</span>,
      renderLeadingUtility: (row) => (
        <input aria-label={`Select ${row.name}`} type="checkbox" />
      ),
    });

    const checkbox = screen.getByLabelText("Select Alpha");
    const utilityCell = checkbox.closest('[role="cell"]');
    if (!(utilityCell instanceof HTMLElement)) {
      throw new Error("utility cell not found");
    }

    expect(utilityCell.className).not.toContain("outline-none");
  });
});

describe("GridTable roving tabindex resolves against the rendered cells", () => {
  it("retains the focused cell as the active cell across a re-render instead of falling back to the first cell", () => {
    renderGridTable({ keyboardCellNavigation: true });
    const lead = leadCellOf("Alpha");
    expect(lead.tabIndex).toBe(0);

    const ownerCell = document.querySelector(
      '[data-grid-cell][data-column-id="owner"]'
    ) as HTMLElement;
    focusCell(ownerCell);

    expect(ownerCell.tabIndex).toBe(0);
    expect(lead.tabIndex).toBe(-1);
  });

  it("falls back to the first rendered cell once the active cell's group collapses", () => {
    renderGridTable({
      groups: [
        { key: "team-a", label: "Team A", items: [ROWS[0]] },
        { key: "team-b", label: "Team B", items: [ROWS[1]] },
      ],
      keyboardCellNavigation: true,
    });
    const alphaOwner = leadCellOf("Alpha").parentElement?.querySelector(
      '[data-grid-cell][data-column-id="owner"]'
    );
    if (!(alphaOwner instanceof HTMLElement)) {
      throw new Error("owner cell for Alpha not found");
    }
    focusCell(alphaOwner);
    expect(alphaOwner.tabIndex).toBe(0);
    expect(leadCellOf("Beta").tabIndex).toBe(-1);

    fireEvent.click(screen.getByRole("button", { name: TEAM_A_HEADER_NAME }));

    expect(screen.queryByText("Alpha")).toBeNull();
    expect(leadCellOf("Beta").tabIndex).toBe(0);
    expect(
      document.querySelectorAll('[data-grid-cell][tabindex="0"]')
    ).toHaveLength(1);
  });
});

describe("GridTable row click guards", () => {
  it("fires onRowClick for a plain, non-interactive, non-navigable click", () => {
    const onRowClick = vi.fn();
    renderGridTable({ onRowClick });

    fireEvent.click(screen.getByText("Alpha"));

    expect(onRowClick).toHaveBeenCalledWith(ROWS[0]);
  });

  it("ignores a click whose target is not an HTMLElement", () => {
    const onRowClick = vi.fn();
    renderGridTable({
      onRowClick,
      renderLead: (row) => (
        <span>
          {row.name}
          {/** biome-ignore lint/a11y/noSvgWithoutTitle: test fixture only */}
          <svg data-testid={`icon-${row.id}`}>
            <circle cx="1" cy="1" r="1" />
          </svg>
        </span>
      ),
    });

    fireEvent.click(screen.getByTestId("icon-1"));

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("ignores a click on an interactive control inside the row", () => {
    const onRowClick = vi.fn();
    renderGridTable({
      onRowClick,
      renderCell: (columnId, row) =>
        columnId === "owner" ? (
          <button type="button">{`Open ${row.name}`}</button>
        ) : (
          row.status
        ),
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Alpha" }));

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("clicking inside a cell with navigation on both fires onRowClick and re-keys the active cell", () => {
    const onRowClick = vi.fn();
    renderGridTable({ keyboardCellNavigation: true, onRowClick });
    const lead = leadCellOf("Alpha");
    expect(lead.tabIndex).toBe(0);

    fireEvent.click(screen.getByText("Beta"));

    expect(onRowClick).toHaveBeenCalledWith(ROWS[1]);
    expect(leadCellOf("Beta").tabIndex).toBe(0);
    expect(lead.tabIndex).toBe(-1);
  });

  it("clicking the row container itself (no cell ancestor) still fires onRowClick but leaves the active cell untouched", () => {
    const onRowClick = vi.fn();
    renderGridTable({ keyboardCellNavigation: true, onRowClick });
    const lead = leadCellOf("Alpha");
    expect(lead.tabIndex).toBe(0);

    const row = lead.closest("[data-grid-row]");
    if (!(row instanceof HTMLElement)) {
      throw new Error("row not found");
    }

    fireEvent.click(row);

    expect(onRowClick).toHaveBeenCalledWith(ROWS[0]);
    expect(lead.tabIndex).toBe(0);
  });
});

describe("GridTableCell — colIndex-less usage renders no role at all", () => {
  it("omits both aria-colindex and role when no colIndex is supplied", () => {
    render(
      <div>
        <GridTableCell>standalone content</GridTableCell>
      </div>
    );

    const cell = screen.getByText("standalone content").closest("div");
    expect(cell).not.toHaveAttribute("role");
    expect(cell).not.toHaveAttribute("aria-colindex");
  });

  it("carries the cell role once colIndex is supplied, for contrast", () => {
    render(
      <div>
        <GridTableCell colIndex={2}>with index</GridTableCell>
      </div>
    );

    const cell = screen.getByRole("cell");
    expect(within(cell).getByText("with index")).toBeInTheDocument();
    expect(cell).toHaveAttribute("aria-colindex", "2");
  });
});
