import {
  GridTableV2,
  type GridTableV2Column,
  type GridTableV2Group,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { GridTableV2CardList } from "@closedloop-ai/design-system/components/ui/grid-table-v2-card-list";
import { TableInlineCreateRow } from "@closedloop-ai/design-system/components/ui/table-inline-create-row";
import type { GridRenderRow } from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const REPLAY_BLOCK = "data-replay-block";
const REPLAY_BLOCK_SELECTOR = `[${REPLAY_BLOCK}]`;

type Row = { id: string; name: string; owner: string };

const COLUMNS: GridTableV2Column[] = [{ id: "owner", label: "Owner" }];
const GRID_TEMPLATE = "minmax(200px, 1fr) 120px";
const ALPHA: Row = { id: "1", name: "Alpha", owner: "ada" };
const BETA: Row = { id: "2", name: "Beta", owner: "linus" };
const ROWS: Row[] = [ALPHA, BETA];
const GAMMA: Row = { id: "3", name: "Gamma", owner: "grace" };
const GROUPS: GridTableV2Group<Row>[] = [
  { key: "a", label: "Group A", items: [ALPHA, GAMMA] },
  { key: "b", label: "Group B", items: [BETA] },
];
const SUBGROUPED: GridTableV2Group<Row>[] = [
  {
    key: "a",
    label: "Group A",
    items: [ALPHA, GAMMA, BETA],
    subgroups: [
      { key: "x", label: "Subgroup X", items: [ALPHA, GAMMA] },
      { key: "y", label: "Subgroup Y", items: [BETA] },
    ],
  },
];

afterEach(() => {
  cleanup();
});

function renderGrid(
  props: Partial<React.ComponentProps<typeof GridTableV2<Row>>> = {}
) {
  return render(
    <div>
      <nav aria-label="pagination">Pager</nav>
      <GridTableV2<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        items={ROWS}
        leadingLabel="Name"
        renderCell={(_columnId, row) => row.owner}
        renderLead={(row) => <span>{row.name}</span>}
        trailingContent={<div data-testid="after-grid">After</div>}
        {...props}
      />
    </div>
  );
}

function bodyBlockOf(grid: HTMLElement): Element {
  const blocks = grid.querySelectorAll(REPLAY_BLOCK_SELECTOR);
  const [block] = blocks;
  if (
    blocks.length !== 1 ||
    block === undefined ||
    block.parentElement !== grid ||
    grid.hasAttribute(REPLAY_BLOCK)
  ) {
    throw new Error(
      `expected one replay-blocked body directly inside an unmarked grid, found ${blocks.length}`
    );
  }
  return block;
}

describe("Session replay block (ISS-13467 DT-26): the shared grid blocks its body as one element", () => {
  it("holds every data row in the one marked element and leaves the column header row, the grid landmark and surrounding chrome outside it", () => {
    renderGrid();
    const grid = screen.getByRole("grid");
    const [header, ...bodyRows] = within(grid).getAllByRole("row");
    if (!header) {
      throw new Error("the grid rendered no column header row");
    }

    expect(bodyRows).toHaveLength(2);
    expect(within(grid).getByText("Alpha")).toBeInTheDocument();
    const block = bodyBlockOf(grid);
    for (const row of bodyRows) {
      expect(row.closest(REPLAY_BLOCK_SELECTOR)).toBe(block);
      expect(row).not.toHaveAttribute(REPLAY_BLOCK);
    }
    expect(within(header).getByText("Owner")).toBeInTheDocument();
    expect(header.closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
    expect(header.querySelector(REPLAY_BLOCK_SELECTOR)).toBeNull();
    const pager = screen.getByRole("navigation", { name: "pagination" });
    expect(pager.closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
    expect(
      screen.getByTestId("after-grid").closest(REPLAY_BLOCK_SELECTOR)
    ).toBeNull();
  });

  it("leaves group header rows in the recording and marks each group's data rows as one element, in a grouped grid", () => {
    renderGrid({ groups: GROUPS, items: [] });
    const grid = screen.getByRole("grid");

    expect(blockedHeaders(grid, ["Group A", "Group B"])).toEqual([]);
    const alpha = rowOf(grid, "Alpha");
    expect(alpha.closest(REPLAY_BLOCK_SELECTOR)).not.toBeNull();
    expect(rowOf(grid, "Gamma").closest(REPLAY_BLOCK_SELECTOR)).toBe(
      alpha.closest(REPLAY_BLOCK_SELECTOR)
    );
    expect(rowOf(grid, "Beta").closest(REPLAY_BLOCK_SELECTOR)).not.toBeNull();
    for (const name of ["Alpha", "Gamma", "Beta"]) {
      expect(rowOf(grid, name)).not.toHaveAttribute(REPLAY_BLOCK);
    }
    expect(grid.querySelectorAll(REPLAY_BLOCK_SELECTOR)).toHaveLength(2);
    expect(grid).not.toHaveAttribute(REPLAY_BLOCK);
    const [columnHeader] = within(grid).getAllByRole("row");
    expect(within(grid).getByText("Owner")).toBeInTheDocument();
    expect(columnHeader?.closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
  });

  it("leaves group and subgroup header rows in the recording and marks each subgroup's data rows, in a subgrouped grid", () => {
    renderGrid({ groups: SUBGROUPED, items: [] });
    const grid = screen.getByRole("grid");

    expect(
      blockedHeaders(grid, ["Group A", "Subgroup X", "Subgroup Y"])
    ).toEqual([]);
    for (const name of ["Alpha", "Gamma", "Beta"]) {
      expect(rowOf(grid, name).closest(REPLAY_BLOCK_SELECTOR)).not.toBeNull();
    }
    expect(grid.querySelectorAll(REPLAY_BLOCK_SELECTOR)).toHaveLength(2);
  });

  it("holds every windowed data row in the one marked element when the body is windowed", () => {
    renderGrid({ virtualizeRows: true });
    const grid = screen.getByRole("grid");
    const rows = within(grid)
      .getAllByRole("row")
      .filter((row) => row.hasAttribute("data-grid-row-id"));

    expect(rows).toHaveLength(2);
    const block = bodyBlockOf(grid);
    for (const row of rows) {
      expect(row.closest(REPLAY_BLOCK_SELECTOR)).toBe(block);
    }
  });

  it("holds after rows (the inline create row) in the one marked element, ungrouped and grouped", () => {
    const createRow = (
      <TableInlineCreateRow
        active={false}
        gridTemplateColumns={GRID_TEMPLATE}
        label="Issue"
        onActivate={() => undefined}
        onCancel={() => undefined}
        onCommit={() => undefined}
      />
    );
    const { unmount } = renderGrid({ renderAfterRows: createRow });
    const grid = screen.getByRole("grid");
    const rows = within(grid).getAllByRole("row");
    const afterRow = rows.at(-1);

    expect(rows).toHaveLength(4);
    expect(afterRow).toHaveAttribute("data-grid-row-id");
    expect(afterRow?.closest(REPLAY_BLOCK_SELECTOR)).toBe(bodyBlockOf(grid));
    expect(rows[0]?.closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
    unmount();

    renderGrid({
      groups: GROUPS,
      items: [],
      renderAfterGroup: () => createRow,
    });
    const groupedGrid = screen.getByRole("grid");
    const groupedRows = within(groupedGrid).getAllByRole("row");
    const afterGroupRows = groupedRows.filter((row) =>
      (row.getAttribute("data-grid-row-id") ?? "").includes("group:")
    );
    expect(afterGroupRows).toHaveLength(2);
    for (const row of afterGroupRows) {
      expect(row.closest(REPLAY_BLOCK_SELECTOR)).not.toBeNull();
    }
    expect(groupedRows[0]?.closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
  });

  it("marks the ungrouped narrow card list as a whole, and each group's cards as one element in a grouped list", () => {
    const renderCardItem = (row: GridRenderRow<Row>) => (
      <div data-testid={`card-${row.rowId}`} key={row.rowId}>
        {row.item.name}
      </div>
    );
    const common = {
      afterGroupNodes: new Map(),
      afterRowsNode: null,
      beginSiblingWalk: () => (items: readonly Row[]) =>
        items.map((item) => ({ item, rowId: item.id, tree: null })),
      collapsedGroups: new Set<string>(),
      groupDropHandlers: () => ({}),
      groupIcon: null,
      renderCardItem,
      showGroupCounts: false,
      toggleGroup: () => undefined,
      ungroupedRows: ROWS.map((item) => ({ item, rowId: item.id, tree: null })),
    };
    const { unmount } = render(<GridTableV2CardList<Row> {...common} />);
    const list = screen.getByTestId("card-1").closest(REPLAY_BLOCK_SELECTOR);
    expect(list).not.toBeNull();
    expect(screen.getByTestId("card-2").closest(REPLAY_BLOCK_SELECTOR)).toBe(
      list
    );
    unmount();

    const { container } = render(
      <GridTableV2CardList<Row> {...common} groups={GROUPS} />
    );
    expect(screen.getByText("Group A")).toBeInTheDocument();
    expect(screen.getByText("Group B")).toBeInTheDocument();
    expect(
      screen.getByText("Group A").closest(REPLAY_BLOCK_SELECTOR)
    ).toBeNull();
    expect(
      screen.getByText("Group B").closest(REPLAY_BLOCK_SELECTOR)
    ).toBeNull();
    const groupACards = screen
      .getByTestId("card-1")
      .closest(REPLAY_BLOCK_SELECTOR);
    expect(groupACards).not.toBeNull();
    expect(screen.getByTestId("card-3").closest(REPLAY_BLOCK_SELECTOR)).toBe(
      groupACards
    );
    expect(
      screen.getByTestId("card-2").closest(REPLAY_BLOCK_SELECTOR)
    ).not.toBeNull();
    expect(container.querySelectorAll(REPLAY_BLOCK_SELECTOR)).toHaveLength(2);
  });

  it("leaves subgroup headers in the recording and marks each subgroup's cards, in a subgrouped card list", () => {
    const { container } = render(
      <GridTableV2CardList<Row>
        afterGroupNodes={new Map()}
        afterRowsNode={null}
        beginSiblingWalk={() => (items: readonly Row[]) =>
          items.map((item) => ({ item, rowId: item.id, tree: null }))
        }
        collapsedGroups={new Set<string>()}
        groupDropHandlers={() => ({})}
        groupIcon={null}
        groups={SUBGROUPED}
        renderCardItem={(row) => (
          <div data-testid={`card-${row.rowId}`} key={row.rowId}>
            {row.item.name}
          </div>
        )}
        showGroupCounts={false}
        toggleGroup={() => undefined}
        ungroupedRows={[]}
      />
    );

    for (const label of ["Group A", "Subgroup X", "Subgroup Y"]) {
      expect(screen.getByText(label).closest(REPLAY_BLOCK_SELECTOR)).toBeNull();
    }
    for (const id of ["card-1", "card-2", "card-3"]) {
      expect(
        screen.getByTestId(id).closest(REPLAY_BLOCK_SELECTOR)
      ).not.toBeNull();
    }
    expect(container.querySelectorAll(REPLAY_BLOCK_SELECTOR)).toHaveLength(2);
  });
});

function rowOf(grid: HTMLElement, name: string): Element {
  const row = within(grid).getByText(name).closest('[role="row"]');
  if (!row) {
    throw new Error(`no row holds ${name}`);
  }
  return row;
}

function blockedHeaders(grid: HTMLElement, labels: string[]): string[] {
  return labels.filter((label) => {
    const header = rowOf(grid, label);
    return (
      header.closest(REPLAY_BLOCK_SELECTOR) !== null ||
      header.querySelector(REPLAY_BLOCK_SELECTOR) !== null
    );
  });
}
