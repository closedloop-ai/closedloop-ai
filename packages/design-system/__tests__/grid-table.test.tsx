import {
  GridTable,
  type GridTableColumn,
} from "@closedloop-ai/design-system/components/ui/grid-table";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string; owner: string; status: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha", owner: "ada", status: "Active" },
  { id: "2", name: "Beta", owner: "linus", status: "Done" },
  { id: "3", name: "Gamma", owner: "grace", status: "Blocked" },
];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
];

const GRID_TEMPLATE = "minmax(200px, 1fr) 120px 120px";

const HEADER_ROW_COUNT = 1;

const EXPECTED_HEADERS = ["Name", "Owner", "Status"];

const EXPECTED_CELLS = [
  ["Alpha", "ada", "Active"],
  ["Beta", "linus", "Done"],
  ["Gamma", "grace", "Blocked"],
];

function renderGridTable() {
  return render(
    <GridTable<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) =>
        columnId === "owner" ? row.owner : row.status
      }
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

describe("GridTable", () => {
  it("renders one row per item with each column's own value in its own cell", () => {
    renderGridTable();

    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(HEADER_ROW_COUNT + ROWS.length);

    const [headerRow, ...bodyRows] = rows;
    expect(
      within(headerRow)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent)
    ).toEqual(EXPECTED_HEADERS);

    expect(
      bodyRows.map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent)
      )
    ).toEqual(EXPECTED_CELLS);
  });
});

const REPLAY_BLOCK = "data-replay-block";
const REPLAY_BLOCK_SELECTOR = `[${REPLAY_BLOCK}]`;

describe("GridTable replay block (ISS-13467 DT-26)", () => {
  it("marks every body row and leaves the column header row unmarked", () => {
    renderGridTable();

    const [headerRow, ...bodyRows] = within(
      screen.getByRole("table")
    ).getAllByRole("row");
    expect(bodyRows).toHaveLength(ROWS.length);
    for (const row of bodyRows) {
      expect(row).toHaveAttribute(REPLAY_BLOCK);
    }
    expect(headerRow).not.toHaveAttribute(REPLAY_BLOCK);
    expect(headerRow?.querySelector(REPLAY_BLOCK_SELECTOR)).toBeNull();
  });

  it("leaves the group header row unmarked and marks its body rows in a grouped table", () => {
    render(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        groups={[{ key: "g", label: "Group one", items: ROWS }]}
        items={[]}
        leadingLabel="Name"
        renderCell={(columnId, row) =>
          columnId === "owner" ? row.owner : row.status
        }
        renderLead={(row) => <span>{row.name}</span>}
      />
    );

    const groupHeader = screen.getByText("Group one").closest('[role="row"]');
    expect(groupHeader).not.toBeNull();
    expect(groupHeader?.closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
    expect(groupHeader?.querySelector(REPLAY_BLOCK_SELECTOR)).toBeNull();
    for (const row of ROWS) {
      expect(
        screen.getByText(row.name).closest('[role="row"]')
      ).toHaveAttribute(REPLAY_BLOCK);
    }
  });

  it("leaves the group header out of the marked cards in a grouped compact list", () => {
    const { container } = render(
      <GridTable<Row>
        cardRender={(row) => <span>{`card ${row.name}`}</span>}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        groups={[{ key: "g", label: "Group one", items: ROWS }]}
        items={[]}
        leadingLabel="Name"
        mode="compact"
        renderCell={(columnId, row) =>
          columnId === "owner" ? row.owner : row.status
        }
        renderLead={(row) => <span>{row.name}</span>}
      />
    );

    expect(screen.getByText("Group one")).toBeInTheDocument();
    expect(
      screen.getByText("Group one").closest(REPLAY_BLOCK_SELECTOR)
    ).toBeNull();
    const cards = screen.getByText("card Alpha").closest(REPLAY_BLOCK_SELECTOR);
    expect(cards).not.toBeNull();
    expect(screen.getByText("card Gamma").closest(REPLAY_BLOCK_SELECTOR)).toBe(
      cards
    );
    expect(container.querySelectorAll(REPLAY_BLOCK_SELECTOR)).toHaveLength(1);
  });

  it("marks the card list as a whole in compact mode", () => {
    render(
      <GridTable<Row>
        cardRender={(row) => <span>{`card ${row.name}`}</span>}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        items={ROWS}
        leadingLabel="Name"
        mode="compact"
        renderCell={(columnId, row) =>
          columnId === "owner" ? row.owner : row.status
        }
        renderLead={(row) => <span>{row.name}</span>}
      />
    );

    const list = screen.getByText("card Alpha").closest(REPLAY_BLOCK_SELECTOR);
    expect(list).not.toBeNull();
    expect(screen.getByText("card Gamma").closest(REPLAY_BLOCK_SELECTOR)).toBe(
      list
    );
  });
});
