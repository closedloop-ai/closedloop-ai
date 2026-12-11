import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  HierarchyAvailability,
  type ProjectTreeResponse,
} from "@repo/api/src/types/project-tree";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { NAME_SORT_OPTIONS } from "@repo/app/shared/lib/sort-comparators";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BASE_PROPS,
  DocumentsView,
  emptyTree,
  FLAT_CATEGORY_PROPS,
  mocks,
  PAGE_DOCUMENTS,
  resetGridViewMocks,
  restoreGridViewMocks,
  stubNarrowViewport,
} from "./documents-view-grid-groups.fixture";

const DRAFT_TOTAL = 4;
const IN_REVIEW_TOTAL = 7;
const SECTION_TOTALS: ReadonlyMap<string, number> = new Map([
  [DocumentStatus.Draft, DRAFT_TOTAL],
  [DocumentStatus.InReview, IN_REVIEW_TOTAL],
]);

const STATUS_AXIS = `${GroupByMode.Status}|`;
const PRIORITY_AXIS = `${GroupByMode.Priority}|`;

const DIGITS_ONLY = /^\d+$/;
const CONTINUED_MARKER = "(continued)";
const LEAD_LABEL_PATTERN = /Name/;
const MORE_ACTIONS_PATTERN = /More actions/;

const GROUPED_DATA_COLUMNS = [
  DocumentColumn.Type,
  DocumentColumn.Assignee,
  DocumentColumn.Parent,
  DocumentColumn.Priority,
];

function columnDividers(row: HTMLElement): number {
  return [row, ...row.querySelectorAll<HTMLElement>("*")].filter((element) =>
    element.classList.contains("border-l")
  ).length;
}

function leadHeader(): HTMLElement {
  const lead = screen
    .getAllByRole("columnheader")
    .find((cell) => cell.getAttribute("data-column-id") === "__leading__");
  if (!lead) {
    throw new Error("no leading column header rendered");
  }
  return lead;
}

const NESTED_CHILD = makeArtifact({
  id: "review-a-child",
  status: DocumentStatus.Draft,
});

function treeWithNestedChild(): ProjectTreeResponse {
  return {
    externalParents: [],
    nodes: [
      {
        children: [
          {
            depth: 1,
            id: NESTED_CHILD.id,
            parentId: "review-a",
            type: ArtifactType.Document,
          },
        ],
        root: { id: "review-a", type: ArtifactType.Document },
      },
    ],
  } as unknown as ProjectTreeResponse;
}

function hierarchyTreeWithNestedChild(): ProjectTreeResponse {
  return {
    ...treeWithNestedChild(),
    hierarchy: {
      capabilities: {
        childPaging: true,
        exactPlacement: true,
        maxVisibleLevels: 4,
        mutationVersion: "version-1",
        rootPaging: true,
      },
      contractVersion: 1,
      diagnostics: [],
      diagnosticsComplete: true,
    },
  };
}

function columnHeader(columnId: DocumentColumn): HTMLElement | undefined {
  return screen
    .getAllByRole("columnheader")
    .find((header) => header.getAttribute("data-column-id") === columnId);
}

function bandHeader(label: string): HTMLElement {
  const header = screen
    .getAllByRole("button")
    .find(
      (button) =>
        button.getAttribute("aria-expanded") !== null &&
        button.textContent?.includes(label) === true
    );
  if (!header) {
    throw new Error(`No band header rendered for "${label}"`);
  }
  return header;
}

describe("DocumentsView grouped body on the shared grid (ISS-9335)", () => {
  afterEach(restoreGridViewMocks);
  beforeEach(resetGridViewMocks);

  it("renders the board's bands through the grid, not its own section rows", () => {
    render(<DocumentsView {...BASE_PROPS} treeData={emptyTree()} />);

    expect(screen.getByRole("treegrid")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryAllByTestId("document-row")).toHaveLength(0);
    expect(screen.getAllByTestId("grid-lead")).toHaveLength(
      PAGE_DOCUMENTS.length
    );
  });

  it("renders children supplied by the expansion-page production hook", () => {
    const baseTree = treeWithNestedChild();
    const root = baseTree.nodes[0];
    if (!root) {
      throw new Error("partial hierarchy fixture requires its root");
    }
    root.children = [];
    root.hierarchy = {
      availability: HierarchyAvailability.Partial,
      childCount: 1,
      hierarchyPath: [root.root.id],
    };
    baseTree.hierarchy = {
      capabilities: {
        childPaging: true,
        exactPlacement: true,
        maxVisibleLevels: 4,
        mutationVersion: "version-1",
        rootPaging: true,
      },
      contractVersion: 1,
      diagnostics: [],
      diagnosticsComplete: true,
    };
    const page = treeWithNestedChild();
    page.nodes = [
      {
        children: [],
        root: page.nodes[0]?.children[0] ?? NESTED_CHILD,
      },
    ] as ProjectTreeResponse["nodes"];
    page.hierarchy = {
      ...baseTree.hierarchy,
      childCount: 1,
      parentArtifactId: root.root.id,
    };
    mocks.useProjectTreeExpansionBatch.mockReturnValue([{ data: [page] }]);

    render(
      <DocumentsView
        {...BASE_PROPS}
        documents={[...PAGE_DOCUMENTS, NESTED_CHILD]}
        projectId="project-1"
        treeData={baseTree}
      />
    );

    expect(screen.getByText(NESTED_CHILD.id)).toBeVisible();
    expect(mocks.useProjectTreeExpansionBatch).toHaveBeenCalledWith(
      "project-1",
      [root.root.id]
    );
  });

  it("states the band's full population, not the rows this page holds", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        sectionTotalsByKey={SECTION_TOTALS}
        treeData={emptyTree()}
      />
    );

    expect(
      within(bandHeader("In review")).getByText(String(IN_REVIEW_TOTAL))
    ).toBeVisible();
    expect(
      within(bandHeader("Draft")).getByText(String(DRAFT_TOTAL))
    ).toBeVisible();
    expect(within(bandHeader("In review")).queryByText("2")).toBeNull();
    expect(within(bandHeader("Draft")).queryByText("1")).toBeNull();
  });

  it("falls back to the page-local count for an unpaged caller", () => {
    render(<DocumentsView {...BASE_PROPS} treeData={emptyTree()} />);

    expect(within(bandHeader("In review")).getByText("2")).toBeVisible();
    expect(within(bandHeader("Draft")).getByText("1")).toBeVisible();
  });

  it("renders no number for a band the supplied totals do not cover", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        sectionTotalsByKey={new Map([[DocumentStatus.Draft, DRAFT_TOTAL]])}
        treeData={emptyTree()}
      />
    );

    expect(
      within(bandHeader("Draft")).getByText(String(DRAFT_TOTAL))
    ).toBeVisible();
    expect(within(bandHeader("In review")).queryByText(DIGITS_ONLY)).toBeNull();
  });

  it("marks a band whose rows began on an earlier page, and only that one", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        continuedSectionKeys={new Set([DocumentStatus.InReview])}
        sectionTotalsByKey={SECTION_TOTALS}
        treeData={emptyTree()}
      />
    );

    expect(
      within(bandHeader("In review")).getByText(CONTINUED_MARKER)
    ).toBeVisible();
    expect(
      within(bandHeader("Draft")).queryByText(CONTINUED_MARKER)
    ).toBeNull();
  });

  it("reports a band collapse to the view's own expansion store", () => {
    render(<DocumentsView {...BASE_PROPS} treeData={emptyTree()} />);

    fireEvent.click(bandHeader("In review"));

    expect(mocks.toggleGroup).toHaveBeenCalledWith(DocumentStatus.InReview);
  });

  it("renders the owner's per-axis collapse and reports a band toggle to it (PRD-720 AC3)", () => {
    const onCollapsedGroupsChange = vi.fn();
    render(
      <DocumentsView
        {...BASE_PROPS}
        collapsedGroups={{
          [STATUS_AXIS]: [DocumentStatus.Draft],
          [PRIORITY_AXIS]: [DocumentStatus.InReview],
        }}
        onCollapsedGroupsChange={onCollapsedGroupsChange}
        treeData={emptyTree()}
      />
    );

    expect(bandHeader("Draft")).toHaveAttribute("aria-expanded", "false");
    expect(bandHeader("In review")).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(bandHeader("In review"));

    expect(onCollapsedGroupsChange).toHaveBeenCalledWith({
      [PRIORITY_AXIS]: [DocumentStatus.InReview],
      [STATUS_AXIS]: [DocumentStatus.Draft, DocumentStatus.InReview],
    });
    expect(mocks.toggleGroup).not.toHaveBeenCalled();
  });

  it("reports a row disclosure to the view's own tree-expansion store", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        documents={[...PAGE_DOCUMENTS, NESTED_CHILD]}
        treeData={treeWithNestedChild()}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Hide nested artifacts" })
    );

    expect(mocks.toggleTreeGroup).toHaveBeenCalledWith("review-a");
    expect(screen.queryAllByRole("row", { selected: true })).toHaveLength(0);
  });

  it("does not move a collapsed child selection to its parent", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        documents={[...PAGE_DOCUMENTS, NESTED_CHILD]}
        treeData={hierarchyTreeWithNestedChild()}
      />
    );
    const childRow = document.querySelector<HTMLElement>(
      `[data-grid-row-id="${NESTED_CHILD.id}"]`
    );
    const parentRow = document.querySelector<HTMLElement>(
      '[data-grid-row-id="review-a"]'
    );
    if (!(childRow && parentRow)) {
      throw new Error(
        "hierarchy selection fixture requires parent and child rows"
      );
    }

    fireEvent.click(childRow);
    expect(childRow).toHaveAttribute("aria-selected", "true");
    fireEvent.click(
      within(parentRow).getByRole("button", {
        name: "Hide nested artifacts",
      })
    );

    expect(parentRow).toHaveAttribute("aria-selected", "false");
  });

  it("removes the redundant Parent column only from the canonical hierarchy", () => {
    const { rerender } = render(
      <DocumentsView
        {...BASE_PROPS}
        documents={[...PAGE_DOCUMENTS, NESTED_CHILD]}
        treeData={hierarchyTreeWithNestedChild()}
        visibleColumns={[DocumentColumn.Type, DocumentColumn.Parent]}
      />
    );

    expect(columnHeader(DocumentColumn.Parent)).toBeUndefined();

    rerender(
      <DocumentsView
        {...BASE_PROPS}
        documents={[...PAGE_DOCUMENTS, NESTED_CHILD]}
        treeData={treeWithNestedChild()}
        visibleColumns={[DocumentColumn.Type, DocumentColumn.Parent]}
      />
    );
    expect(columnHeader(DocumentColumn.Parent)).toBeVisible();
  });

  it("keeps select-all in the lead header, adding no track to do it", () => {
    render(<DocumentsView {...FLAT_CATEGORY_PROPS} treeData={emptyTree()} />);

    expect(within(leadHeader()).getByRole("checkbox")).toBeVisible();
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
  });

  it("selects every rendered row from the header checkbox", () => {
    render(<DocumentsView {...FLAT_CATEGORY_PROPS} treeData={emptyTree()} />);
    const rowCount = screen.getAllByTestId("grid-lead").length;
    expect(rowCount).toBeGreaterThan(0);

    expect(screen.queryAllByRole("row", { selected: true })).toHaveLength(0);

    fireEvent.click(within(leadHeader()).getByRole("checkbox"));

    expect(screen.getAllByRole("row", { selected: true })).toHaveLength(
      rowCount
    );
  });

  it("PRD-718 AC4 extends a Shift range from the name cell's checkbox in painted order", () => {
    render(<DocumentsView {...FLAT_CATEGORY_PROPS} treeData={emptyTree()} />);
    const leads = screen.getAllByTestId("grid-lead");
    expect(leads.length).toBeGreaterThanOrEqual(3);

    fireEvent.click(leads[0]);
    fireEvent.click(leads[2], { shiftKey: true });

    expect(
      screen
        .getAllByRole("row", { selected: true })
        .map((row) => row.getAttribute("data-grid-row-id"))
    ).toEqual(leads.slice(0, 3).map((lead) => lead.textContent));
  });

  it("leaves rows in a collapsed band out of the header checkbox's select-all", () => {
    const { rerender } = render(
      <DocumentsView
        {...FLAT_CATEGORY_PROPS}
        collapsedGroups={{ [STATUS_AXIS]: [DocumentStatus.Draft] }}
        onCollapsedGroupsChange={vi.fn()}
        treeData={emptyTree()}
      />
    );
    expect(bandHeader("Draft")).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(within(leadHeader()).getByRole("checkbox"));
    rerender(
      <DocumentsView
        {...FLAT_CATEGORY_PROPS}
        collapsedGroups={{}}
        onCollapsedGroupsChange={vi.fn()}
        treeData={emptyTree()}
      />
    );

    expect(
      screen
        .getAllByRole("row", { selected: true })
        .map((row) => row.getAttribute("data-grid-row-id"))
        .sort()
    ).toEqual(["review-a", "review-b"]);
  });

  it("offers the board's own three sort keys, not a single toggle", () => {
    render(<DocumentsView {...BASE_PROPS} treeData={emptyTree()} />);

    fireEvent.pointerDown(
      within(leadHeader()).getByRole("button", { name: LEAD_LABEL_PATTERN }),
      { button: 0, ctrlKey: false }
    );

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(NAME_SORT_OPTIONS.map((option) => option.label));
  });

  it("renders a My Tasks mount's grouped tree on the grid", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        loadingLabel="Loading tasks…"
        sectionTotalsByKey={SECTION_TOTALS}
        storageKey="my-tasks"
        treeData={emptyTree()}
      />
    );

    expect(screen.getByRole("treegrid")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryAllByTestId("document-row")).toHaveLength(0);
    expect(bandHeader("In review")).toBeVisible();
    expect(bandHeader("Draft")).toBeVisible();
  });

  it("renders a documents-index mount's grouped flat category on the grid", () => {
    render(<DocumentsView {...FLAT_CATEGORY_PROPS} treeData={null} />);

    expect(screen.getByRole("grid")).toBeVisible();
    expect(screen.queryByRole("treegrid")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryAllByTestId("document-row")).toHaveLength(0);
    expect(screen.getAllByTestId("grid-lead")).toHaveLength(
      PAGE_DOCUMENTS.length
    );
    expect(bandHeader("In review")).toBeVisible();
  });

  it("draws one column divider per header track in every grouped data row", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        treeData={emptyTree()}
        visibleColumns={GROUPED_DATA_COLUMNS}
      />
    );

    const headerRow = leadHeader().closest('[role="row"]');
    if (!(headerRow instanceof HTMLElement)) {
      throw new Error("no header row rendered");
    }
    const headerDividers = columnDividers(headerRow);
    const dataRows = screen
      .getAllByTestId("grid-lead")
      .map((lead) => lead.closest('[role="row"]'))
      .filter((row): row is HTMLElement => row instanceof HTMLElement);

    expect(dataRows).toHaveLength(PAGE_DOCUMENTS.length);
    for (const row of dataRows) {
      expect(columnDividers(row)).toBe(headerDividers);
    }
  });

  it("keeps the ungrouped board on the ungrouped body", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        groupBy={GroupByMode.None}
        treeData={emptyTree()}
      />
    );

    expect(screen.queryByRole("treegrid")).toBeNull();
    expect(screen.getAllByTestId("document-row").length).toBeGreaterThan(0);
  });

  it("projects the ungrouped project tree through the narrow shared list", () => {
    stubNarrowViewport();

    render(
      <DocumentsView
        {...BASE_PROPS}
        groupBy={GroupByMode.None}
        treeData={emptyTree()}
        visibleColumns={[]}
      />
    );

    expect(screen.getByRole("treegrid")).toBeVisible();
    expect(screen.queryAllByTestId("document-row")).toHaveLength(0);
    expect(screen.getAllByRole("columnheader")).toHaveLength(1);
    expect(
      screen.getByRole("columnheader", { name: LEAD_LABEL_PATTERN })
    ).toBeVisible();
  });

  it("projects flat document rows with favorite, select-all, and the row menu reachable", () => {
    stubNarrowViewport();

    render(
      <NavigationProvider adapter={createMemoryNavigation().adapter}>
        <DocumentsView
          {...FLAT_CATEGORY_PROPS}
          groupBy={GroupByMode.None}
          treeData={emptyTree()}
          visibleColumns={[]}
        />
      </NavigationProvider>
    );

    expect(screen.getByRole("grid")).toBeVisible();
    expect(screen.queryAllByTestId("document-row")).toHaveLength(0);
    expect(screen.getAllByRole("columnheader")).toHaveLength(1);
    expect(within(leadHeader()).getByRole("checkbox")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Favorite" })).toHaveLength(
      PAGE_DOCUMENTS.length
    );
    // ISS-14491 ("Drop it"): no "..." button; a right-click opens the menu.
    expect(
      screen.queryAllByRole("button", { name: MORE_ACTIONS_PATTERN })
    ).toHaveLength(0);
    const firstRow = document.querySelector("[data-grid-row-id]");
    if (!firstRow) {
      throw new Error("Missing a document row to right-click");
    }
    fireEvent.contextMenu(firstRow);
    expect(
      screen.getByRole("menuitem", { name: "Move to Project" })
    ).toBeInTheDocument();
  });
});
