import {
  GridTableV2,
  type GridTableV2Column,
  type GridTableV2Group,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { GridTableV2Mode } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; children?: Row[] };

const COLUMNS: GridTableV2Column[] = [{ id: "name", label: "Name" }];
const GRID_TEMPLATE = "minmax(200px, 1fr) 120px";
const ANY_DIGIT = /\d/;
const LEAD_LABEL_PATTERN = /Name/;
const NAME_OPTION_PATTERN = /Name/;

const ALPHA: Row = { id: "1", name: "Alpha" };
const BETA: Row = { id: "2", name: "Beta" };
const CHILD: Row = { id: "1a", name: "Alpha child" };
const ALPHA_WITH_CHILD: Row = { ...ALPHA, children: [CHILD] };

function renderGrid(
  props: Partial<React.ComponentProps<typeof GridTableV2<Row>>>
) {
  return render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      items={[]}
      leadingLabel="Name"
      renderCell={(_columnId, row) => `cell for ${row.id}`}
      renderLead={(row) => row.name}
      {...props}
    />
  );
}

function ControlledCollapseGrid({
  onRenderedItemsChange,
}: {
  onRenderedItemsChange: (items: readonly Row[]) => void;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  return (
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      groupCollapse={{
        isCollapsed: (key) => collapsed.has(key),
        setCollapsed: (key, isCollapsed) => {
          const next = new Set(collapsed);
          if (isCollapsed) {
            next.add(key);
          } else {
            next.delete(key);
          }
          setCollapsed(next);
        },
      }}
      groups={[
        { items: [ALPHA], key: "active", label: "Active" },
        { items: [BETA], key: "done", label: "Done" },
      ]}
      items={[]}
      leadingLabel="Name"
      onRenderedItemsChange={onRenderedItemsChange}
      renderCell={(_columnId, row) => `cell for ${row.id}`}
      renderLead={(row) => row.name}
    />
  );
}

function openLeadSortMenu(name: RegExp) {
  fireEvent.pointerDown(screen.getByRole("button", { name }), {
    button: 0,
    ctrlKey: false,
  });
}

function bandHeader(label: string): HTMLElement {
  const header = screen
    .getAllByRole("button")
    .find((button) => button.textContent?.includes(label));
  if (!header) {
    throw new Error(`no band header for ${label}`);
  }
  return header;
}

describe("a band's count", () => {
  it("derives from its own rows when the host declares none", () => {
    renderGrid({
      groups: [{ items: [ALPHA, BETA], key: "active", label: "Active" }],
    });

    expect(bandHeader("Active").textContent).toContain("2");
  });

  it("states the host's population instead of the rows on this page", () => {
    renderGrid({
      groups: [
        { count: 40, items: [ALPHA, BETA], key: "active", label: "Active" },
      ],
    });

    expect(bandHeader("Active").textContent).toContain("40");
    expect(bandHeader("Active").textContent).not.toContain("2");
  });

  it("renders NO number when the host declares it cannot state one", () => {
    renderGrid({
      groups: [
        { count: null, items: [ALPHA, BETA], key: "active", label: "Active" },
      ],
    });

    expect(bandHeader("Active").textContent).not.toMatch(ANY_DIGIT);
  });

  it("stays suppressed by showGroupCounts even when the host declared one", () => {
    renderGrid({
      groups: [
        { count: 40, items: [ALPHA, BETA], key: "active", label: "Active" },
      ],
      showGroupCounts: false,
    });

    expect(bandHeader("Active").textContent).not.toMatch(ANY_DIGIT);
  });

  it("marks a band whose rows began on an earlier page", () => {
    renderGrid({
      groups: [
        {
          count: 40,
          isContinued: true,
          items: [ALPHA],
          key: "active",
          label: "Active",
        },
      ],
    });

    expect(bandHeader("Active").textContent).toContain("(continued)");
  });
});

describe("nested group after-row placement", () => {
  it("session AC-004 (ISS-13697 Daveth ruling) mounts a subgroup's own trailing row beneath its rows", () => {
    renderGrid({
      groups: [
        {
          items: [],
          key: "owner-a",
          label: "Owner A",
          subgroups: [
            { items: [ALPHA], key: "active", label: "Active" },
            { items: [BETA], key: "done", label: "Done" },
          ],
        },
      ],
      renderAfterSubgroup: (subgroup) =>
        subgroup.key === "active" ? (
          <span aria-hidden="true">Loading next rows</span>
        ) : null,
    });

    const active = document.querySelector<HTMLElement>(
      '[data-grid-cell-id=\'["owner-a","active"]\']'
    );
    const done = document.querySelector<HTMLElement>(
      '[data-grid-cell-id=\'["owner-a","done"]\']'
    );
    expect(active).toContainElement(screen.getByText("Loading next rows"));
    expect(active?.lastElementChild).toHaveTextContent("Loading next rows");
    expect(done).not.toHaveTextContent("Loading next rows");
  });

  it("session AC-004 (ISS-13697 Daveth ruling) mounts a subgroup's trailing node inside the compact card band", () => {
    renderGrid({
      cardRender: (row) => <div>{row.name}</div>,
      groups: [
        {
          items: [],
          key: "owner-a",
          label: "Owner A",
          subgroups: [
            { items: [ALPHA], key: "active", label: "Active" },
            { items: [BETA], key: "done", label: "Done" },
          ],
        },
      ],
      mode: GridTableV2Mode.Compact,
      renderAfterSubgroup: (subgroup) =>
        subgroup.key === "active" ? (
          <span data-after-subgroup="">Loading next rows</span>
        ) : null,
    });

    const active = document.querySelector<HTMLElement>(
      '[data-grid-cell-id=\'["owner-a","active"]\']'
    );
    const loading = screen.getByText("Loading next rows");
    expect(active).toContainElement(loading);
    expect(Array.from(active?.querySelectorAll("*") ?? []).at(-1)).toBe(
      loading
    );
    expect(document.querySelectorAll("[data-after-subgroup]")).toHaveLength(1);
  });
});

describe("host-owned band collapse", () => {
  const GROUPS: GridTableV2Group<Row>[] = [
    { items: [ALPHA], key: "active", label: "Active" },
  ];

  it("paints a band the host reports collapsed, with no toggle of its own", () => {
    renderGrid({
      groupCollapse: { isCollapsed: () => true, setCollapsed: vi.fn() },
      groups: GROUPS,
    });

    expect(screen.queryByText("Alpha")).toBeNull();
  });

  it("reports a toggle to the host rather than remembering it", () => {
    const setCollapsed = vi.fn();
    renderGrid({
      groupCollapse: { isCollapsed: () => false, setCollapsed },
      groups: GROUPS,
    });

    fireEvent.click(bandHeader("Active"));

    expect(setCollapsed).toHaveBeenCalledWith("active", true);
    expect(screen.getByText("Alpha")).toBeTruthy();
  });

  it("reports the post-collapse visible rows to the host", () => {
    const onRenderedItemsChange = vi.fn();
    render(
      <ControlledCollapseGrid onRenderedItemsChange={onRenderedItemsChange} />
    );
    onRenderedItemsChange.mockClear();

    fireEvent.click(bandHeader("Active"));

    expect(onRenderedItemsChange).toHaveBeenCalledWith([BETA]);
  });
});

describe("host-owned row expansion", () => {
  const GROUPS: GridTableV2Group<Row>[] = [
    { items: [ALPHA_WITH_CHILD], key: "active", label: "Active" },
  ];

  it("paints a row the host reports open, past the grid's own seed", () => {
    renderGrid({
      defaultExpandedRowIds: [],
      getChildren: (row) => row.children,
      groups: GROUPS,
      rowExpansion: { isExpanded: () => true, setExpanded: vi.fn() },
    });

    expect(screen.getByText("Alpha child")).toBeTruthy();
  });

  it("reports a disclosure press to the host and notifies the change listener", () => {
    const setExpanded = vi.fn();
    const onRowExpandedChange = vi.fn();
    renderGrid({
      getChildren: (row) => row.children,
      groups: GROUPS,
      onRowExpandedChange,
      rowExpansion: { isExpanded: () => false, setExpanded },
    });

    fireEvent.click(screen.getByRole("button", { name: "Expand row" }));

    expect(setExpanded).toHaveBeenCalledWith("1", true);
    expect(onRowExpandedChange).toHaveBeenCalledWith(ALPHA_WITH_CHILD, true);
    expect(screen.queryByText("Alpha child")).toBeNull();
  });

  it("drops descendants from the selection population when a parent collapses", () => {
    const onRenderedItemsChange = vi.fn();
    renderGrid({
      defaultExpandedRowIds: [ALPHA_WITH_CHILD.id],
      getChildren: (row) => row.children,
      groups: GROUPS,
      onRenderedItemsChange,
    });
    expect(onRenderedItemsChange).toHaveBeenLastCalledWith([
      ALPHA_WITH_CHILD,
      CHILD,
    ]);
    onRenderedItemsChange.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Collapse row" }));

    expect(screen.queryByText("Alpha child")).toBeNull();
    expect(onRenderedItemsChange).toHaveBeenLastCalledWith([ALPHA_WITH_CHILD]);
  });
});

describe("without the ports", () => {
  it("still owns band collapse in its own state", () => {
    renderGrid({
      groups: [{ items: [ALPHA], key: "active", label: "Active" }],
    });

    expect(screen.getByText("Alpha")).toBeTruthy();
    fireEvent.click(bandHeader("Active"));
    expect(screen.queryByText("Alpha")).toBeNull();
  });

  it("still seeds row expansion from defaultExpandedRowIds", () => {
    renderGrid({
      defaultExpandedRowIds: ["1"],
      getChildren: (row) => row.children,
      groups: [{ items: [ALPHA_WITH_CHILD], key: "active", label: "Active" }],
    });

    expect(screen.getByText("Alpha child")).toBeTruthy();
  });
});

describe("the lead header's own controls", () => {
  const GROUPS: GridTableV2Group<Row>[] = [
    { items: [ALPHA, BETA], key: "active", label: "Active" },
  ];

  it("renders no select-all checkbox for a table that declares none", () => {
    renderGrid({ groups: GROUPS });

    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("puts select-all in the lead header cell, claiming no track of its own", () => {
    renderGrid({ groups: GROUPS, onSelectAll: vi.fn(), showSelectAll: true });

    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).toBeTruthy();
    expect(checkbox.closest('[data-column-id="__leading__"]')).toBeTruthy();
    expect(screen.getAllByRole("columnheader")).toHaveLength(
      COLUMNS.length + 1
    );
  });

  it("reports a select-all press, and reads its tri-state from the host", () => {
    const onSelectAll = vi.fn();
    const { rerender } = renderGrid({
      groups: GROUPS,
      onSelectAll,
      showSelectAll: true,
      someSelected: true,
    });

    expect(screen.getByRole("checkbox").getAttribute("data-state")).toBe(
      "indeterminate"
    );
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onSelectAll).toHaveBeenCalledWith(true);

    rerender(
      <GridTableV2<Row>
        allSelected
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        groups={GROUPS}
        items={[]}
        leadingLabel="Name"
        onSelectAll={onSelectAll}
        renderCell={(_columnId, row) => `cell for ${row.id}`}
        renderLead={(row) => row.name}
        showSelectAll
      />
    );
    expect(screen.getByRole("checkbox").getAttribute("data-state")).toBe(
      "checked"
    );
  });

  it("offers every lead sort key as a menu item, and cycles asc to desc to clear", () => {
    const onSort = vi.fn();
    const onClearSort = vi.fn();
    const options = [
      { key: "title", label: "Name" },
      { key: "status", label: "Status" },
      { key: "slug", label: "ID" },
    ];

    const first = renderGrid({
      groups: GROUPS,
      leadingSortOptions: options,
      onClearSort,
      onSort,
      sortBy: "status",
    });
    openLeadSortMenu(LEAD_LABEL_PATTERN);
    fireEvent.click(
      screen.getByRole("menuitem", { name: NAME_OPTION_PATTERN })
    );
    expect(onSort).toHaveBeenCalledWith("title", "asc");
    first.unmount();

    const second = renderGrid({
      groups: GROUPS,
      leadingSortOptions: options,
      onClearSort,
      onSort,
      sortBy: "title",
      sortDir: "asc",
    });
    openLeadSortMenu(LEAD_LABEL_PATTERN);
    fireEvent.click(
      screen.getByRole("menuitem", { name: NAME_OPTION_PATTERN })
    );
    expect(onSort).toHaveBeenCalledWith("title", "desc");
    second.unmount();

    renderGrid({
      groups: GROUPS,
      leadingSortOptions: options,
      onClearSort,
      onSort,
      sortBy: "title",
      sortDir: "desc",
    });
    openLeadSortMenu(LEAD_LABEL_PATTERN);
    fireEvent.click(
      screen.getByRole("menuitem", { name: NAME_OPTION_PATTERN })
    );
    expect(onClearSort).toHaveBeenCalledTimes(1);
  });

  it("announces the lead column's sort state from whichever option is active", () => {
    renderGrid({
      groups: GROUPS,
      leadingSortOptions: [
        { key: "title", label: "Name" },
        { key: "slug", label: "ID" },
      ],
      onSort: vi.fn(),
      sortBy: "slug",
      sortDir: "desc",
    });

    const lead = screen
      .getAllByRole("columnheader")
      .find((cell) => cell.getAttribute("data-column-id") === "__leading__");
    expect(lead?.getAttribute("aria-sort")).toBe("descending");
  });
});
