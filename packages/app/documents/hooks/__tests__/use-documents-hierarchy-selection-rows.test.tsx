import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  collectHierarchyMoveEntities,
  useDocumentsHierarchySelectionRows,
} from "@repo/app/documents/hooks/use-documents-hierarchy-selection-rows";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFilterItem } from "./table-filter-fixtures";

const mocks = vi.hoisted(() => ({
  buildRenderedItems: vi.fn(),
  buildCollapseVisibleItems: vi.fn(),
  useContextGroupExpansion: vi.fn(),
  useHierarchyPlacement: vi.fn(),
}));

vi.mock(
  "@repo/app/documents/lib/table-view-pipeline",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/lib/table-view-pipeline")
    >()),
    buildRenderedItems: mocks.buildRenderedItems,
    buildCollapseVisibleItems: mocks.buildCollapseVisibleItems,
  })
);
vi.mock("@repo/app/documents/hooks/use-context-group-expansion", () => ({
  useContextGroupExpansion: mocks.useContextGroupExpansion,
}));
vi.mock("@repo/app/documents/hooks/use-hierarchy-placement", () => ({
  useHierarchyPlacement: mocks.useHierarchyPlacement,
}));

const doc1 = makeFilterItem("d1");
const doc2 = makeFilterItem("d2");
const branchRow = makeFilterItem("b1");
Reflect.set(branchRow, "kind", "branch");

const manualIsExpanded = (key: string) => key === "manual";
const baseIsTreeExpanded = (key: string) => key === "base";
const expandTreeGroup = vi.fn();

type Input = Parameters<typeof useDocumentsHierarchySelectionRows>[0];

function makeInput(overrides: Partial<Input> = {}): Input {
  return {
    contextExpandedIds: new Set(["ctx"]),
    isGroupExpanded: () => false,
    toggleGroup: vi.fn(),
    isTreeGroupExpanded: baseIsTreeExpanded,
    projectId: "p1",
    projectVersion: "v1",
    currentOrderingEnabled: true,
    renderedItems: [doc1],
    selectedIds: new Set<string>(),
    treeRoots: [],
    groupBy: GroupByMode.None,
    gridGroups: [],
    isGroupedView: false,
    flatItems: [],
    groups: [],
    isSectionExpanded: () => true,
    ...overrides,
  };
}

function setup(enabled: boolean, input: Input) {
  mocks.useHierarchyPlacement.mockReturnValue({ enabled });
  return renderHook(() => useDocumentsHierarchySelectionRows(input));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useContextGroupExpansion.mockReturnValue({
    isTreeGroupExpanded: manualIsExpanded,
    expandTreeGroup,
  });
  mocks.buildRenderedItems.mockReturnValue([doc1, branchRow, doc2]);
  mocks.buildCollapseVisibleItems.mockReturnValue([branchRow, doc2]);
});

describe("useDocumentsHierarchySelectionRows", () => {
  it("passes expansion inputs with defaultExpanded true to the context hook", () => {
    const input = makeInput();
    setup(false, input);
    expect(mocks.useContextGroupExpansion).toHaveBeenCalledWith({
      contextExpandedIds: input.contextExpandedIds,
      defaultExpanded: true,
      isGroupExpanded: input.isGroupExpanded,
      toggleGroup: input.toggleGroup,
    });
  });

  it("builds manual items with the manual expansion predicate", () => {
    const input = makeInput({ groupBy: GroupByMode.None, isGroupedView: true });
    setup(false, input);
    expect(mocks.buildRenderedItems).toHaveBeenCalledWith({
      groupBy: input.groupBy,
      gridGroups: input.gridGroups,
      isGroupedView: true,
      flatItems: input.flatItems,
      groups: input.groups,
      isGroupExpanded: manualIsExpanded,
    });
  });

  it("feeds manual items, selection, and placement callback to placement hook", () => {
    const input = makeInput({
      selectedIds: new Set(["d1"]),
      treeRoots: [doc2],
    });
    setup(false, input);
    expect(mocks.useHierarchyPlacement).toHaveBeenCalledWith({
      projectId: "p1",
      projectVersion: "v1",
      currentOrderingEnabled: true,
      renderedItems: [doc1, branchRow, doc2],
      selectedIds: input.selectedIds,
      treeRoots: [doc2],
      onInsidePlaced: expandTreeGroup,
    });
  });

  describe("placement disabled", () => {
    it("uses the caller's rendered items unfiltered", () => {
      const input = makeInput({ renderedItems: [branchRow, doc1] });
      const { result } = setup(false, input);
      expect(result.current.visibleRenderedItems).toBe(input.renderedItems);
      expect(result.current.selectableRenderedItems).toBe(input.renderedItems);
    });

    it("paints with the caller's tree expansion and keeps non-document rows", () => {
      const input = makeInput();
      const { result } = setup(false, input);
      expect(mocks.buildCollapseVisibleItems).toHaveBeenCalledWith({
        groupBy: input.groupBy,
        gridGroups: input.gridGroups,
        isGroupedView: input.isGroupedView,
        flatItems: input.flatItems,
        groups: input.groups,
        isGroupExpanded: baseIsTreeExpanded,
        isSectionExpanded: input.isSectionExpanded,
      });
      expect(result.current.paintedItems).toEqual([branchRow, doc2]);
      expect(result.current.selectablePaintedItems).toBe(
        result.current.paintedItems
      );
    });
  });

  describe("placement enabled", () => {
    it("uses manually expanded items and filters selectable rows to documents", () => {
      const { result } = setup(true, makeInput({ renderedItems: [doc1] }));
      expect(result.current.visibleRenderedItems).toEqual([
        doc1,
        branchRow,
        doc2,
      ]);
      expect(result.current.selectableRenderedItems).toEqual([doc1, doc2]);
    });

    it("paints with the manual expansion and filters selectable painted rows", () => {
      const { result } = setup(true, makeInput());
      expect(mocks.buildCollapseVisibleItems).toHaveBeenCalledWith(
        expect.objectContaining({ isGroupExpanded: manualIsExpanded })
      );
      expect(result.current.paintedItems).toEqual([branchRow, doc2]);
      expect(result.current.selectablePaintedItems).toEqual([doc2]);
    });
  });

  it("returns the placement and expansion hook results", () => {
    const { result } = setup(true, makeInput());
    expect(result.current.hierarchyPlacement).toEqual({ enabled: true });
    expect(result.current.manualExpansion.expandTreeGroup).toBe(
      expandTreeGroup
    );
  });
});

describe("collectHierarchyMoveEntities", () => {
  it("returns id-only entities for selected rows in rendered order", () => {
    const items: DocumentRowItem[] = [doc2, doc1, branchRow];
    expect(collectHierarchyMoveEntities(new Set(["d1", "d2"]), items)).toEqual([
      { id: "d2" },
      { id: "d1" },
    ]);
  });

  it("includes non-document rows when selected (pins current behavior; no kind filter)", () => {
    expect(
      collectHierarchyMoveEntities(new Set(["b1"]), [doc1, branchRow])
    ).toEqual([{ id: "b1" }]);
  });

  it("returns empty when nothing is selected", () => {
    expect(collectHierarchyMoveEntities(new Set(), [doc1])).toEqual([]);
  });
});
