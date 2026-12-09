import { GRID_ROW_DRAG_TYPE } from "@repo/design-system/lib/grid-table-v2-group-drop";
import { buildSubgroupKey } from "@repo/design-system/lib/grid-table-v2-rows";
import type {
  GridTableV2Column,
  GridTableV2Group,
  GridTableV2Props,
} from "@repo/design-system/lib/grid-table-v2-types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ProductGridTableV2CardCompatibility,
  ProductGridTableV2CardCompatibilityBody,
} from "../product-grid-table-v2-card-compatibility";

type Row = { id: string; name: string; children?: Row[] };

const COLUMNS: readonly GridTableV2Column[] = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
];

const ALPHA: Row = { id: "a", name: "Alpha" };
const BETA: Row = { id: "b", name: "Beta" };
const CHILD: Row = { id: "c", name: "Child" };
const PARENT: Row = { id: "p", name: "Parent", children: [CHILD] };

const EXPAND_LABEL = "Expand row";
const COLLAPSE_LABEL = "Collapse row";

const HEADER_WITH_COUNT = /^Group one1$/;
const HEADER_WITHOUT_COUNT = /^Group one$/;

afterEach(cleanup);

function header(label: string): HTMLElement {
  const button = screen.getByText(label).closest("button");
  if (!button) {
    throw new Error(`no header for ${label}`);
  }
  return button;
}

function compatibility(
  overrides: Partial<ProductGridTableV2CardCompatibility<Row>> = {}
): ProductGridTableV2CardCompatibility<Row> {
  return {
    render: (item, columns, favoriteAction) => (
      <div data-slot="card">
        <span>{item.name}</span>
        <span data-testid={`columns-${item.id}`}>
          {columns.map((column) => column.id).join(",")}
        </span>
        {favoriteAction}
        <button type="button">{`inner-${item.id}`}</button>
      </div>
    ),
    ...overrides,
  };
}

function baseProps(
  overrides: Partial<GridTableV2Props<Row>> = {}
): GridTableV2Props<Row> {
  return {
    columns: COLUMNS,
    getRowId: (item) => item.id,
    gridTemplateColumns: "1fr",
    items: [ALPHA, BETA],
    leadingLabel: "Name",
    renderCell: () => null,
    renderLead: () => null,
    ...overrides,
  };
}

function renderBody({
  compat = compatibility(),
  props = baseProps(),
  renderFavorite,
}: {
  compat?: ProductGridTableV2CardCompatibility<Row>;
  props?: GridTableV2Props<Row>;
  renderFavorite?: (item: Row) => ReactNode;
} = {}) {
  return render(
    <ProductGridTableV2CardCompatibilityBody
      compatibility={compat}
      props={props}
      renderFavorite={renderFavorite}
    />
  );
}

function selectableProps(
  overrides: Partial<GridTableV2Props<Row>> = {}
): GridTableV2Props<Row> {
  return baseProps({
    isRowSelected: (item) => item.id === BETA.id,
    onRowClick: vi.fn(),
    onRowKeyboardNavigate: vi.fn(),
    ...overrides,
  });
}

const selectionLabel = (item: Row, selected: boolean) =>
  `${item.name} ${selected ? "selected" : "unselected"}`;

function twoGroups(): GridTableV2Group<Row>[] {
  return [
    { items: [ALPHA], key: "g1", label: "Group one" },
    { items: [BETA], key: "g2", label: "Group two" },
  ];
}

describe("ungrouped cards", () => {
  it("renders each card in column order with its favorite and the after-rows node", () => {
    renderBody({
      props: baseProps({
        columnOrder: ["owner", "status"],
        renderAfterRows: <p>after rows</p>,
      }),
      renderFavorite: (item) => <span>{`fav-${item.id}`}</span>,
    });
    expect(screen.getByTestId("columns-a")).toHaveTextContent("owner,status");
    expect(screen.getByText("fav-a")).toBeInTheDocument();
    expect(screen.getByText("fav-b")).toBeInTheDocument();
    expect(screen.getByText("after rows")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("renders the per-item after node beneath its card", () => {
    renderBody({
      props: baseProps({
        renderAfterItem: (item) =>
          item.id === ALPHA.id ? <p>after alpha</p> : null,
      }),
    });
    expect(screen.getByText("after alpha")).toBeInTheDocument();
  });
});

describe("selectable cards", () => {
  it("names each card with the selection label and marks the selected one", () => {
    renderBody({
      compat: compatibility({ getSelectionLabel: selectionLabel }),
      props: selectableProps(),
    });
    const alpha = screen.getByRole("group", { name: "Alpha unselected" });
    const beta = screen.getByRole("group", { name: "Beta selected" });
    expect(alpha).not.toHaveAttribute("data-state");
    expect(beta).toHaveAttribute("data-state", "selected");
    expect(alpha).toHaveAttribute("tabindex", "0");
  });

  it("activates the row on a mouse click with the rendered items", () => {
    const onRowClick = vi.fn();
    renderBody({
      compat: compatibility({ getSelectionLabel: selectionLabel }),
      props: selectableProps({ onRowClick }),
    });
    fireEvent.click(screen.getByRole("group", { name: "Alpha unselected" }));
    expect(onRowClick).toHaveBeenCalledWith(ALPHA, expect.anything(), [
      ALPHA,
      BETA,
    ]);
  });

  it.each(["Enter", " "])(
    "selects from the keyboard on %j when the card itself has focus",
    (key) => {
      const onRowKeyboardNavigate = vi.fn();
      renderBody({
        compat: compatibility({ getSelectionLabel: selectionLabel }),
        props: selectableProps({ onRowKeyboardNavigate }),
      });
      fireEvent.keyDown(
        screen.getByRole("group", { name: "Alpha unselected" }),
        { key }
      );
      expect(onRowKeyboardNavigate).toHaveBeenCalledWith(
        ALPHA,
        expect.anything(),
        [ALPHA, BETA]
      );
    }
  );

  it("ignores other keys and keys aimed at a nested control", () => {
    const onRowKeyboardNavigate = vi.fn();
    renderBody({
      compat: compatibility({ getSelectionLabel: selectionLabel }),
      props: selectableProps({ onRowKeyboardNavigate }),
    });
    fireEvent.keyDown(screen.getByRole("group", { name: "Alpha unselected" }), {
      key: "a",
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "inner-a" }), {
      key: "Enter",
    });
    expect(onRowKeyboardNavigate).not.toHaveBeenCalled();
  });

  it.each([
    ["getSelectionLabel", {}, compatibility()],
    [
      "isRowSelected",
      { isRowSelected: undefined },
      compatibility({ getSelectionLabel: selectionLabel }),
    ],
    [
      "onRowClick",
      { onRowClick: undefined },
      compatibility({ getSelectionLabel: selectionLabel }),
    ],
    [
      "onRowKeyboardNavigate",
      { onRowKeyboardNavigate: undefined },
      compatibility({ getSelectionLabel: selectionLabel }),
    ],
  ])("is not selectable without %s", (_name, missing, compat) => {
    renderBody({ compat, props: selectableProps(missing) });
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });
});

describe("grouped cards", () => {
  it("renders a header per group with its count, and its after-group node", () => {
    renderBody({
      props: baseProps({
        groups: twoGroups(),
        renderAfterGroup: (group) => <p>{`after ${group.key}`}</p>,
      }),
    });
    expect(header("Group one")).toHaveAttribute("aria-expanded", "true");
    expect(header("Group one")).toHaveTextContent(HEADER_WITH_COUNT);
    expect(screen.getByText("after g1")).toBeInTheDocument();
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("hides counts when showGroupCounts is false", () => {
    renderBody({
      props: baseProps({ groups: twoGroups(), showGroupCounts: false }),
    });
    expect(header("Group one")).toHaveTextContent(HEADER_WITHOUT_COUNT);
  });

  it("collapses and reopens a group from its header with internal state", () => {
    renderBody({
      props: baseProps({
        groups: twoGroups(),
        renderAfterGroup: (group) => <p>{`after ${group.key}`}</p>,
      }),
    });
    const groupHeader = header("Group one");
    fireEvent.click(groupHeader);
    expect(groupHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Alpha")).toBeNull();
    expect(screen.queryByText("after g1")).toBeNull();
    expect(screen.getByText("Beta")).toBeInTheDocument();
    fireEvent.click(groupHeader);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("asks the host to collapse when it owns group collapse", () => {
    const setCollapsed = vi.fn();
    renderBody({
      props: baseProps({
        groupCollapse: {
          isCollapsed: (key) => key === "g2",
          setCollapsed,
        },
        groups: twoGroups(),
      }),
    });
    expect(screen.queryByText("Beta")).toBeNull();
    fireEvent.click(header("Group one"));
    expect(setCollapsed).toHaveBeenCalledWith("g1", true);
    fireEvent.click(header("Group two"));
    expect(setCollapsed).toHaveBeenCalledWith("g2", false);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("renders subgroups and collapses one under its composed key", () => {
    const setCollapsed = vi.fn();
    const groups: GridTableV2Group<Row>[] = [
      {
        items: [ALPHA, BETA],
        key: "g1",
        label: "Group one",
        subgroups: [
          { items: [ALPHA], key: "s1", label: "Sub one" },
          { items: [BETA], key: "s2", label: "Sub two" },
        ],
      },
    ];
    renderBody({
      props: baseProps({
        groupCollapse: {
          isCollapsed: (key) => key === buildSubgroupKey("g1", "s2"),
          setCollapsed,
        },
        groups,
      }),
    });
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.queryByText("Beta")).toBeNull();
    expect(header("Sub two")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(header("Sub one"));
    expect(setCollapsed).toHaveBeenCalledWith(
      buildSubgroupKey("g1", "s1"),
      true
    );
  });

  it("hides subgroups when the parent group is collapsed", () => {
    const groups: GridTableV2Group<Row>[] = [
      {
        items: [ALPHA],
        key: "g1",
        label: "Group one",
        subgroups: [{ items: [ALPHA], key: "s1", label: "Sub one" }],
      },
    ];
    renderBody({ props: baseProps({ groups }) });
    fireEvent.click(header("Group one"));
    expect(screen.queryByText("Sub one")).toBeNull();
  });

  it("drops a dragged row onto a subgroup band", () => {
    const onGroupDrop = vi.fn();
    const subgroup: GridTableV2Group<Row> = {
      items: [BETA],
      key: "s1",
      label: "Sub one",
    };
    const groups: GridTableV2Group<Row>[] = [
      {
        items: [ALPHA, BETA],
        key: "g1",
        label: "Group one",
        subgroups: [subgroup],
      },
    ];
    renderBody({ props: baseProps({ groups, onGroupDrop }) });
    const band = screen.getByText("Beta").closest(".border-l");
    if (!(band instanceof HTMLElement)) {
      throw new Error("subgroup band not found");
    }
    fireEvent.drop(band, {
      dataTransfer: { getData: () => "" },
    });
    expect(onGroupDrop).not.toHaveBeenCalled();
    fireEvent.drop(band, {
      dataTransfer: {
        getData: (type: string) => (type === GRID_ROW_DRAG_TYPE ? BETA.id : ""),
      },
    });
    expect(onGroupDrop).toHaveBeenCalledWith(BETA, groups[0], subgroup, "end");
  });
});

describe("tree cards", () => {
  const treeProps = (overrides: Partial<GridTableV2Props<Row>> = {}) =>
    baseProps({
      collapseRowLabel: COLLAPSE_LABEL,
      expandRowLabel: EXPAND_LABEL,
      getChildren: (item) => item.children,
      items: [PARENT],
      ...overrides,
    });

  it("expands a parent card from its control with internal state", () => {
    const onRowExpandedChange = vi.fn();
    renderBody({ props: treeProps({ onRowExpandedChange }) });
    expect(screen.queryByText("Child")).toBeNull();
    const control = screen.getByRole("button", { name: EXPAND_LABEL });
    expect(control).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(control);
    expect(screen.getByText("Child")).toBeInTheDocument();
    expect(onRowExpandedChange).toHaveBeenCalledWith(PARENT, true);
    expect(
      screen.getByRole("button", { name: COLLAPSE_LABEL })
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("seeds expansion from defaultExpandedRowIds", () => {
    renderBody({ props: treeProps({ defaultExpandedRowIds: [PARENT.id] }) });
    expect(screen.getByText("Child")).toBeInTheDocument();
  });

  it("reads expansion from a host-owned rowExpansion", () => {
    const setExpanded = vi.fn();
    renderBody({
      props: treeProps({
        rowExpansion: { isExpanded: () => true, setExpanded },
      }),
    });
    expect(screen.getByText("Child")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: COLLAPSE_LABEL }));
    expect(setExpanded).toHaveBeenCalledWith(PARENT.id, false);
  });

  it("expands tree rows inside an open group", () => {
    renderBody({
      props: treeProps({
        defaultExpandedRowIds: [PARENT.id],
        groups: [{ items: [PARENT], key: "g1", label: "Group one" }],
      }),
    });
    expect(screen.getByText("Child")).toBeInTheDocument();
  });
});

const REPLAY_BLOCK_SELECTOR = "[data-replay-block]";

function replayBlockOf(text: string): Element | null {
  return screen.getByText(text).closest(REPLAY_BLOCK_SELECTOR);
}

describe("replay block on the card body (ISS-13467 DT-26)", () => {
  it("marks the ungrouped body, holding the cards and the after-rows node", () => {
    renderBody({
      props: baseProps({ renderAfterRows: <p>after rows</p> }),
    });

    const body = replayBlockOf("Alpha");
    expect(body).not.toBeNull();
    expect(replayBlockOf("Beta")).toBe(body);
    expect(replayBlockOf("after rows")).toBe(body);
  });

  it("leaves group headers unmarked and marks each group's cards and after-group node as one element, in a grouped body", () => {
    renderBody({
      props: baseProps({
        groups: twoGroups(),
        renderAfterGroup: (group) => <p>{`after ${group.key}`}</p>,
      }),
    });

    expect(screen.getByText("Group one")).toBeInTheDocument();
    expect(replayBlockOf("Group one")).toBeNull();
    expect(replayBlockOf("Group two")).toBeNull();
    const groupOne = replayBlockOf("Alpha");
    expect(groupOne).not.toBeNull();
    expect(replayBlockOf("after g1")).toBe(groupOne);
    const groupTwo = replayBlockOf("Beta");
    expect(groupTwo).not.toBeNull();
    expect(replayBlockOf("after g2")).toBe(groupTwo);
    expect(groupTwo).not.toBe(groupOne);
  });
});
