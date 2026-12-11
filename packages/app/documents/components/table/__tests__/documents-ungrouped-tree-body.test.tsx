import { DndContext } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

import type { Artifact } from "@repo/api/src/types/artifact";
import { ArtifactType } from "@repo/api/src/types/artifact";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import type { DisplayGroup } from "@repo/app/documents/components/table/document-tree";
import { RankInteractionMode } from "@repo/app/documents/components/table/sort-keys";
import { documentTreeRoots } from "@repo/app/documents/lib/documents-grid-groups";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";
import {
  makeArtifact,
  makePlanArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import {
  RowContextMenuOrigin,
  type RowContextMenuRenderer,
  useRowContextMenu,
} from "@repo/design-system/components/ui/row-context-menu";
import { formatGridCardSelectionLabel } from "@repo/design-system/lib/grid-table-aria";
import {
  DocumentsUngroupedTreeBody,
  REORDER_ROW_LABEL,
} from "../documents-ungrouped-tree-body";

function makeRootItem(id: string): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({ id, slug: id, title: `Root ${id}` }),
  };
}

function makeChildItem(id: string): DocumentRowItem {
  return {
    kind: "document",
    data: makePlanArtifact({ id, slug: id, title: `Child ${id}` }),
  };
}

function renderTreeGroup(
  group: DisplayGroup,
  options: {
    isGroupExpanded?: (key: string) => boolean;
    toggleGroup?: (key: string) => void;
    renderRowMenu?: RowContextMenuRenderer<DocumentRowItem>;
    rankInteractionMode?: RankInteractionMode;
  } = {}
) {
  const isGroupExpanded = options.isGroupExpanded ?? (() => false);
  const toggleGroup = options.toggleGroup ?? vi.fn();
  const result = render(
    <TreeBodyWithRowMenu
      isExpanded={isGroupExpanded}
      items={documentTreeRoots([group])}
      parentMap={new Map()}
      rankInteractionMode={options.rankInteractionMode}
      renderRowMenu={options.renderRowMenu}
      toggleRow={toggleGroup}
      visibleColumns={[Col.Type]}
    />
  );
  return { ...result, toggleGroup };
}

/** The body with the one row menu its view mounts (ISS-14491). */
function TreeBodyWithRowMenu({
  renderRowMenu,
  ...props
}: Parameters<typeof DocumentsUngroupedTreeBody>[0] & {
  renderRowMenu?: RowContextMenuRenderer<DocumentRowItem>;
}) {
  const rowContextMenu = useRowContextMenu(renderRowMenu);
  return (
    <>
      <DocumentsUngroupedTreeBody {...props} contextMenu={rowContextMenu} />
      {rowContextMenu.menu}
    </>
  );
}

function findChevronButtons(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>("button")
  ).filter((btn) => btn.querySelector("svg.lucide-chevron-right") !== null);
}

describe("DocumentsUngroupedTreeBody — root row chevron rendering", () => {
  it("renders an enabled chevron on the root when the group has children", () => {
    const root = makeRootItem("root-1");
    const child = makeChildItem("child-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [child],
    };

    const { container } = renderTreeGroup(group);

    const chevrons = findChevronButtons(container);
    expect(chevrons).toHaveLength(1);

    const rootChevron = chevrons[0];
    expect(rootChevron).toBeEnabled();
    expect(rootChevron.className).toContain("hover:bg-muted");
    expect(rootChevron.className).not.toContain("cursor-default");
  });

  it("invokes toggleGroup with the group key when the root chevron is clicked", () => {
    const root = makeRootItem("root-1");
    const child = makeChildItem("child-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [child],
    };
    const toggleGroup = vi.fn();

    const { container } = renderTreeGroup(group, { toggleGroup });

    const [rootChevron] = findChevronButtons(container);
    fireEvent.click(rootChevron);

    expect(toggleGroup).toHaveBeenCalledTimes(1);
    expect(toggleGroup).toHaveBeenCalledWith(group.groupKey);
  });

  it("rotates the root chevron when the group is expanded", () => {
    const root = makeRootItem("root-1");
    const child = makeChildItem("child-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [child],
    };

    const { container } = renderTreeGroup(group, {
      isGroupExpanded: (key) => key === group.groupKey,
    });

    const [rootChevron] = findChevronButtons(container);
    const icon = rootChevron.querySelector("svg.lucide-chevron-right");
    expect(icon?.getAttribute("class") ?? "").toContain("rotate-90");
  });

  it("renders no chevron on the root when the group has no children", () => {
    const root = makeRootItem("root-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [],
    };

    const { container } = renderTreeGroup(group);

    expect(findChevronButtons(container)).toHaveLength(0);
  });

  it("renders the root chevron regardless of `root.children` (driven by group.children)", () => {
    const root = makeRootItem("root-1");
    expect(
      (root as DocumentRowItem & { children?: DocumentRowItem[] }).children
    ).toBeUndefined();

    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [makeChildItem("child-1")],
    };

    const { container } = renderTreeGroup(group);
    expect(findChevronButtons(container)).toHaveLength(1);
  });
});

describe("DocumentsUngroupedTreeBody — Plan collapse (regression)", () => {
  function makePlanRootGroup(): DisplayGroup {
    const root: DocumentRowItem = {
      kind: "document",
      data: makePlanArtifact({ id: "plan-root-1", slug: "PLN-1" }),
    };
    return {
      groupKey: root.data.id,
      root,
      children: [makeBranchItem("branch-1")],
    };
  }

  it("renders an enabled chevron on a root-level Plan that has children", () => {
    const { container } = renderTreeGroup(makePlanRootGroup());

    const chevrons = findChevronButtons(container);
    expect(chevrons).toHaveLength(1);
    expect(chevrons[0]).toBeEnabled();
    expect(chevrons[0]?.className).toContain("hover:bg-muted");
  });

  it("toggles the group when the root Plan chevron is clicked", () => {
    const toggleGroup = vi.fn();
    const group = makePlanRootGroup();

    const { container } = renderTreeGroup(group, { toggleGroup });

    const [chevron] = findChevronButtons(container);
    fireEvent.click(chevron);

    expect(toggleGroup).toHaveBeenCalledTimes(1);
    expect(toggleGroup).toHaveBeenCalledWith(group.groupKey);
  });

  it("hides children when the root Plan group is collapsed", () => {
    const { container } = renderTreeGroup(makePlanRootGroup(), {
      isGroupExpanded: () => false,
    });

    expect(getRows(container)).toHaveLength(1);
  });

  it("shows children when the root Plan group is expanded", () => {
    const { container } = renderTreeGroup(makePlanRootGroup(), {
      isGroupExpanded: () => true,
    });

    expect(getRows(container)).toHaveLength(2);
  });

  function makeNestedPlanGroup(): {
    group: DisplayGroup;
    childPlanId: string;
  } {
    const prdRoot = makeRootItem("prd-1");
    const childPlan: DocumentRowItem = {
      kind: "document",
      data: makePlanArtifact({ id: "child-plan-1", slug: "PLN-2" }),
      children: [makeBranchItem("plan-branch-1")],
    };
    return {
      group: {
        groupKey: prdRoot.data.id,
        root: prdRoot,
        children: [childPlan],
      },
      childPlanId: childPlan.data.id,
    };
  }

  it("renders a chevron on a child Plan that has nested items", () => {
    const { group } = makeNestedPlanGroup();

    const { container } = renderTreeGroup(group, {
      isGroupExpanded: () => true,
    });

    expect(findChevronButtons(container)).toHaveLength(2);

    expect(getRows(container)).toHaveLength(3);
  });

  it("collapses a child Plan independently of its parent", () => {
    const { group, childPlanId } = makeNestedPlanGroup();

    const { container } = renderTreeGroup(group, {
      isGroupExpanded: (key) => key !== childPlanId,
    });

    expect(getRows(container)).toHaveLength(2);
  });

  it("toggles a child Plan with its own id when its chevron is clicked", () => {
    const { group, childPlanId } = makeNestedPlanGroup();
    const toggleGroup = vi.fn();

    const { container } = renderTreeGroup(group, {
      isGroupExpanded: () => true,
      toggleGroup,
    });

    const [, childChevron] = findChevronButtons(container);
    fireEvent.click(childChevron);

    expect(toggleGroup).toHaveBeenCalledWith(childPlanId);
  });
});

function makeBranchItem(id: string): DocumentRowItem {
  const data: Artifact = {
    id,
    type: ArtifactType.Branch,
    subtype: null,
    name: `Branch ${id}`,
    slug: null,
    externalUrl: "https://github.com/org/repo/pull/42",
    organizationId: "org-1",
    projectId: "project-1",
    status: "ACTIVE",
    priority: null,
    assigneeId: null,
    assignee: null,
    createdById: "user-1",
    dueDate: null,
    sortOrder: null,
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-02"),
  };
  return { kind: "branch", data };
}

function getRows(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("div.group\\/row"));
}

function getIndentWidths(container: HTMLElement): number[] {
  return getRows(container).map((row) => {
    const spacer = row.querySelector<HTMLElement>(
      'div[aria-hidden="true"].shrink-0[style]'
    );
    return spacer ? Number.parseInt(spacer.style.width, 10) : 0;
  });
}

describe("DocumentsUngroupedTreeBody — depth indentation and rank-slot alignment", () => {
  function makeNestedGroup(): DisplayGroup {
    const root = makeRootItem("root-1");
    const grandchild = makeChildItem("grandchild-1");
    const child: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ id: "child-1", slug: "child-1", title: "Child" }),
      children: [grandchild],
    };
    return { groupKey: root.data.id, root, children: [child] };
  }

  it("indents each tree level one slot width deeper than its parent", () => {
    const { container } = renderTreeGroup(makeNestedGroup(), {
      isGroupExpanded: () => true,
    });

    expect(getIndentWidths(container)).toEqual([0, 28, 56]);
  });

  it("keeps the rank slot inline so the grid gains no extra leading column", () => {
    const { container } = renderTreeGroup(makeNestedGroup(), {
      isGroupExpanded: () => true,
      rankInteractionMode: RankInteractionMode.DisabledGrouped,
    });

    const rows = getRows(container);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.style.gridTemplateColumns.startsWith("28px")).toBe(false);
    }

    const [rootRow, ...childRows] = rows;
    expect(rootRow?.querySelector("svg.lucide-grip-vertical")).not.toBeNull();
    for (const childRow of childRows) {
      expect(childRow.querySelector("svg.lucide-grip-vertical")).toBeNull();
      expect(
        childRow.querySelector('div[aria-hidden="true"].w-7.shrink-0')
      ).not.toBeNull();
    }
    expect(getIndentWidths(container)).toEqual([0, 28, 56]);
  });

  it("keeps the flag-off rank grip visible on row hover and keyboard focus", () => {
    const { container } = renderTreeGroup(makeNestedGroup(), {
      rankInteractionMode: RankInteractionMode.Enabled,
    });

    const handle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Reorder row"]'
    );
    expect(handle).not.toBeNull();
    expect(handle).toHaveAttribute("data-grid-contextual-action", "");
    expect(handle).toHaveClass(
      "opacity-0",
      "group-hover/row:opacity-100",
      "focus-visible:opacity-100",
      "touch:opacity-100"
    );
    expect(handle?.parentElement).not.toHaveAttribute(
      "data-grid-contextual-action"
    );
  });
});

describe("DocumentsUngroupedTreeBody — group-internal borders", () => {
  function getRowBorderFlags(container: HTMLElement): boolean[] {
    return getRows(container).map(
      (row) => row.querySelector("div.absolute.border-b") !== null
    );
  }

  it("draws the bottom border only on the group's last visible row", () => {
    const root = makeRootItem("root-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [makeChildItem("child-1"), makeChildItem("child-2")],
    };

    const { container } = renderTreeGroup(group, {
      isGroupExpanded: () => true,
    });

    expect(getRowBorderFlags(container)).toEqual([false, false, true]);
  });

  it("draws the border on the root when the group is collapsed", () => {
    const root = makeRootItem("root-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [makeChildItem("child-1")],
    };

    const { container } = renderTreeGroup(group, {
      isGroupExpanded: () => false,
    });

    expect(getRowBorderFlags(container)).toEqual([true]);
  });
});

describe("DocumentsUngroupedTreeBody — per-row context menu", () => {
  it("ISS-14491 opens each tree row's own menu on a right-click (delete entry point in the tree)", () => {
    // root plan and the nested branch — reaches its OWN row menu, so the tree
    // view's path to deleting a branch artifact stays reachable. Since
    // ISS-14491 the menu opens on a right-click, built from the row's item.
    const root: DocumentRowItem = {
      kind: "document",
      data: makePlanArtifact({ id: "plan-1", slug: "PLAN-1" }),
    };
    const branch = makeBranchItem("branch-1");
    const group: DisplayGroup = {
      groupKey: root.data.id,
      root,
      children: [branch],
    };
    const renderRowMenu = vi.fn((item: DocumentRowItem) => (
      <ContextMenuItem>{`Delete ${item.data.id}`}</ContextMenuItem>
    ));

    const { container } = renderTreeGroup(group, {
      renderRowMenu,
      isGroupExpanded: () => true,
    });

    expect(
      container.querySelector(`[data-grid-row-id="${root.data.id}"]`)
    ).toBeInTheDocument();
    expect(screen.queryByRole("menu")).toBeNull();
    const branchRow = container.querySelector(
      `[data-grid-row-id="${branch.data.id}"]`
    );
    if (!branchRow) {
      throw new Error("Missing branch row");
    }
    fireEvent.contextMenu(branchRow);
    expect(renderRowMenu).toHaveBeenCalledWith(
      branch,
      expect.objectContaining({ origin: RowContextMenuOrigin.Pointer })
    );
    expect(
      screen.getByRole("menuitem", { name: `Delete ${branch.data.id}` })
    ).toBeInTheDocument();
  });
});

describe("DocumentsUngroupedTreeBody — row menu on a touch long-press", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ISS-14491 Q-012 opens the pressed row's menu after a long-press", () => {
    vi.useFakeTimers();
    const root = makeRootItem("root-1");
    const renderRowMenu = (item: DocumentRowItem) => (
      <ContextMenuItem>{`Delete ${item.data.id}`}</ContextMenuItem>
    );
    const { container } = renderTreeGroup(
      { children: [], groupKey: root.data.id, root },
      { renderRowMenu }
    );
    const row = container.querySelector(`[data-grid-row-id="${root.data.id}"]`);
    if (!row) {
      throw new Error("Missing root row");
    }
    fireEvent.pointerDown(row, { pointerId: 4, pointerType: "touch" });
    expect(screen.queryByRole("menu")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(
      screen.getByRole("menuitem", { name: `Delete ${root.data.id}` })
    ).toBeInTheDocument();
  });
});

describe("DocumentsUngroupedTreeBody — stack-rank subtree handles (ISS-12462)", () => {
  const ROOT_WITH_CHILD_ID = "root-1";
  const LONE_ROOT_ID = "root-2";
  const CHILD_ID = "child-1";

  function renderRankable() {
    const items = documentTreeRoots([
      {
        children: [makeChildItem(CHILD_ID)],
        groupKey: ROOT_WITH_CHILD_ID,
        root: makeRootItem(ROOT_WITH_CHILD_ID),
      },
      {
        children: [],
        groupKey: LONE_ROOT_ID,
        root: makeRootItem(LONE_ROOT_ID),
      },
    ]);
    return render(
      <DndContext>
        <SortableContext
          items={[ROOT_WITH_CHILD_ID, LONE_ROOT_ID]}
          strategy={verticalListSortingStrategy}
        >
          <DocumentsUngroupedTreeBody
            isExpanded={() => true}
            items={items}
            parentMap={new Map()}
            rankInteractionMode={RankInteractionMode.Enabled}
            toggleRow={vi.fn()}
            visibleColumns={[Col.Type]}
          />
        </SortableContext>
      </DndContext>
    );
  }

  function rowTitled(container: HTMLElement, title: string): HTMLElement {
    const row = getRows(container).find((candidate) =>
      candidate.textContent?.includes(title)
    );
    if (!row) {
      throw new Error(`no row titled "${title}"`);
    }
    return row;
  }

  it("gives each root exactly one reorder handle and its descendants none", () => {
    const { container, getAllByRole } = renderRankable();

    const handles = getAllByRole("button", { name: REORDER_ROW_LABEL });
    expect(handles).toHaveLength(2);
    for (const rootTitle of [
      `Root ${ROOT_WITH_CHILD_ID}`,
      `Root ${LONE_ROOT_ID}`,
    ]) {
      const row = rowTitled(container, rootTitle);
      expect(handles.filter((handle) => row.contains(handle))).toHaveLength(1);
    }
    const childRow = rowTitled(container, `Child ${CHILD_ID}`);
    expect(handles.some((handle) => childRow.contains(handle))).toBe(false);
  });

  it("moves a root's visible descendants inside the same sortable node as the root", () => {
    const { container } = renderRankable();

    const rootRow = rowTitled(container, `Root ${ROOT_WITH_CHILD_ID}`);
    const childRow = rowTitled(container, `Child ${CHILD_ID}`);
    const loneRow = rowTitled(container, `Root ${LONE_ROOT_ID}`);
    const sortableNode = rootRow.closest<HTMLElement>(
      `[data-sortable-subtree-id="${ROOT_WITH_CHILD_ID}"]`
    );

    expect(sortableNode).not.toBeNull();
    expect(sortableNode?.contains(childRow)).toBe(true);
    expect(sortableNode?.contains(loneRow)).toBe(false);
  });
});

describe("DocumentsUngroupedTreeBody — manual hierarchy handles", () => {
  it("uses the row title when an artifact has an empty slug", () => {
    const root = makeRootItem("root-1");
    root.data.slug = "";
    const { getByRole } = render(
      <DndContext>
        <SortableContext
          items={[root.data.id]}
          strategy={verticalListSortingStrategy}
        >
          <DocumentsUngroupedTreeBody
            isExpanded={() => true}
            items={[root]}
            manualPlacementEnabled
            parentMap={new Map()}
            rankInteractionMode={RankInteractionMode.Enabled}
            toggleRow={vi.fn()}
            visibleColumns={[Col.Type]}
          />
        </SortableContext>
      </DndContext>
    );

    expect(
      getByRole("button", { name: manualReorderHandleLabel("Root root-1") })
    ).toBeInTheDocument();
  });

  it("keeps document drag and selection affordances but excludes branch rows", () => {
    const root = makeRootItem("root-1");
    const childDocument = makeChildItem("child-1");
    const child = makeBranchItem("branch-1");
    root.children = [childDocument, child];
    const { getByRole, container } = render(
      <DndContext>
        <SortableContext
          items={[root.data.id, childDocument.data.id, child.data.id]}
          strategy={verticalListSortingStrategy}
        >
          <DocumentsUngroupedTreeBody
            isExpanded={() => true}
            items={[root]}
            manualPlacementEnabled
            parentMap={new Map()}
            rankInteractionMode={RankInteractionMode.Enabled}
            showCheckbox
            toggleRow={vi.fn()}
            visibleColumns={[Col.Type]}
          />
        </SortableContext>
      </DndContext>
    );
    const rootHandle = getByRole("button", {
      name: manualReorderHandleLabel("root-1"),
    });
    const childHandle = getByRole("button", {
      name: manualReorderHandleLabel("child-1"),
    });
    for (const handle of [rootHandle, childHandle]) {
      expect(handle).toHaveClass("touch-none");
      for (const focusClass of CHIP_FOCUS_RING_CLASS.split(" ")) {
        expect(handle).toHaveClass(focusClass);
      }
      expect(handle).toHaveClass("focus-visible:ring-offset-2");
      expect(handle).toHaveClass("focus-visible:ring-offset-background");
    }
    const branchRow = getRows(container).find((row) =>
      row.textContent?.includes("Branch branch-1")
    );
    expect(
      screen.queryByRole("button", {
        name: manualReorderHandleLabel("Branch branch-1"),
      })
    ).not.toBeInTheDocument();
    expect(branchRow?.querySelector("[role='checkbox']")).toBeNull();
    expect(branchRow?.querySelector("[style='width: 28px;']")).not.toBeNull();
    expect(getByRole("link", { name: "Root root-1" })).toHaveAttribute(
      "draggable",
      "false"
    );
    expect(
      container.querySelector('[data-sortable-subtree-id="root-1"] span.w-20')
    ).toBeEmptyDOMElement();
    const checkbox = getByRole("checkbox", {
      name: formatGridCardSelectionLabel("Child child-1", false),
    });
    checkbox.focus();
    expect(checkbox).toHaveFocus();
    expect(checkbox.parentElement).toHaveClass("focus-within:opacity-100");
  });
});
