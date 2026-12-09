import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus } from "@repo/api/src/types/document";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  flags: new Set<string>(),
  expanded: (_id: string): boolean => true,
}));

vi.mock("@repo/app/projects/hooks/use-project-tree", () => ({
  useProjectTree: () => ({ data: undefined, isLoading: false }),
  useProjectTreeExpansionBatch: () => [],
}));
vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagEnabled: (key: string) => mocks.flags.has(key),
    useFeatureFlagEnabledOptional: (key: string) => mocks.flags.has(key),
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    clearPersistedSort: vi.fn(),
    clearSort: vi.fn(),
    setSort: vi.fn(),
    sortBy: null,
    sortDir: "asc",
  }),
}));
vi.mock("@repo/app/shared/hooks/use-group-expansion", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGroupExpansion: () => ({ isExpanded: () => true, toggleGroup: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-context-group-expansion", () => ({
  useContextGroupExpansion: () => ({
    isTreeGroupExpanded: mocks.expanded,
    toggleTreeGroup: vi.fn(),
  }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useMergeDocuments: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-stack-ranking", () => ({
  useStackRanking: () => ({
    handleDragEnd: vi.fn(),
    isDndEnabled: false,
    isRankableMenuItem: () => false,
    moveToBottom: vi.fn(),
    moveToTop: vi.fn(),
    rankItemIds: [],
    rankInteractionMode: undefined,
  }),
}));
vi.mock("@repo/app/documents/components/favorite-button", () => ({
  FavoriteButton: () => null,
}));
vi.mock("@repo/app/documents/components/table/documents-bulk-actions", () => ({
  DocumentsBulkActions: ({ rowIds }: { rowIds: readonly string[] }) => (
    <div data-testid="bulk-actions">{rowIds.join(",")}</div>
  ),
}));
vi.mock("@repo/app/documents/components/table/documents-bulk-rail", () => ({
  DocumentsBulkRail: ({ selectedIds }: { selectedIds: readonly string[] }) => (
    <div data-testid="bulk-rail">{selectedIds.join(",")}</div>
  ),
}));
vi.mock("@repo/app/documents/components/table/cells/name-cell", () => ({
  NameCell: ({
    isSelected,
    item,
    onSelectionChange,
    showCheckbox,
  }: {
    isSelected?: boolean;
    item: { data: { id: string } };
    onSelectionChange?: (id: string, checked: boolean) => void;
    showCheckbox?: boolean;
  }) => (
    <span>
      {showCheckbox ? (
        <input
          aria-label={rowCheckboxName(item.data.id)}
          checked={Boolean(isSelected)}
          onChange={(event) =>
            onSelectionChange?.(item.data.id, event.target.checked)
          }
          type="checkbox"
        />
      ) : null}
      {item.data.id}
    </span>
  ),
}));

import { DocumentsView } from "@repo/app/documents/components/table/documents-view";

const PARENT = makeArtifact({ id: "parent", status: DocumentStatus.Draft });
const CHILD = makeArtifact({ id: "child", status: DocumentStatus.Draft });
const SOLO = makeArtifact({ id: "solo", status: DocumentStatus.InReview });
const DOCUMENTS = [PARENT, CHILD, SOLO];
const PAINTED_WHEN_EXPANDED = ["parent", "child", "solo"];

function assignedTree(): ProjectTreeResponse {
  return {
    externalParents: [],
    nodes: [
      {
        children: [
          {
            depth: 1,
            id: CHILD.id,
            parentId: PARENT.id,
            type: ArtifactType.Document,
          },
        ],
        root: { id: PARENT.id, type: ArtifactType.Document },
      },
      { children: [], root: { id: SOLO.id, type: ArtifactType.Document } },
    ],
  } as unknown as ProjectTreeResponse;
}

function renderTab(filterCategory: FilterCategory, groupBy: GroupByMode) {
  return render(
    <DocumentsView
      documents={DOCUMENTS}
      filterCategory={filterCategory}
      filterText=""
      groupBy={groupBy}
      storageKey="my-tasks"
      treeData={assignedTree()}
      visibleColumns={[DocumentColumn.Type]}
    />
  );
}

function rowCheckboxName(id: string): string {
  return `row ${id}`;
}

function rowCheckbox(id: string): HTMLElement {
  return screen.getByRole("checkbox", { name: rowCheckboxName(id) });
}

function rowCheckboxIds(): string[] {
  return screen
    .queryAllByRole("checkbox")
    .map((box) => box.getAttribute("aria-label") ?? "")
    .filter((name) => name.startsWith(rowCheckboxName("")))
    .map((name) => name.slice(rowCheckboxName("").length));
}

function selectAllCheckboxes(): HTMLElement[] {
  return screen
    .queryAllByRole("checkbox")
    .filter(
      (box) => !box.getAttribute("aria-label")?.startsWith(rowCheckboxName(""))
    );
}

function selectedRowIds(): string[] {
  return PAINTED_WHEN_EXPANDED.filter(
    (id) =>
      screen.queryByRole("checkbox", { name: rowCheckboxName(id) }) !== null &&
      (rowCheckbox(id) as HTMLInputElement).checked
  );
}

function barActionNames(count: number): string[] {
  const label = screen.getByText(
    `${count} ${count === 1 ? "item" : "items"} selected`
  );
  const bar = label.parentElement;
  if (!bar) {
    throw new Error("selection bar has no container");
  }
  return within(bar)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

const BODIES = [
  ["the ungrouped body", GroupByMode.None],
  ["the grouped grid", GroupByMode.Status],
] as const;

describe("DocumentsView All tab row selection (ISS-14401)", () => {
  let restoreViewport: (() => void) | undefined;

  beforeEach(() => {
    mocks.flags.clear();
    mocks.expanded = () => true;
  });

  afterEach(() => {
    restoreViewport?.();
    restoreViewport = undefined;
  });

  it.each(BODIES)(
    "paints a checkbox on every All-tab row and select-all in the header, on %s",
    (_body, groupBy) => {
      renderTab("all", groupBy);

      expect(rowCheckboxIds().sort()).toEqual(
        [...PAINTED_WHEN_EXPANDED].sort()
      );
      expect(selectAllCheckboxes()).toHaveLength(1);
    }
  );

  it.each(BODIES)(
    "selects a parent row and its child independently, on %s",
    (_body, groupBy) => {
      renderTab("all", groupBy);

      fireEvent.click(rowCheckbox(PARENT.id));
      expect(selectedRowIds()).toEqual([PARENT.id]);

      fireEvent.click(rowCheckbox(CHILD.id));
      expect(selectedRowIds()).toEqual([PARENT.id, CHILD.id]);

      fireEvent.click(rowCheckbox(PARENT.id));
      expect(selectedRowIds()).toEqual([CHILD.id]);
    }
  );

  it.each(BODIES)(
    "selects only painted rows from select-all, leaving a collapsed parent's child out, on %s",
    (_body, groupBy) => {
      mocks.expanded = (id) => id !== PARENT.id;
      const view = renderTab("all", groupBy);
      expect(rowCheckboxIds()).not.toContain(CHILD.id);

      const [selectAll] = selectAllCheckboxes();
      fireEvent.click(selectAll);
      expect(screen.getByText("2 items selected")).toBeVisible();

      mocks.expanded = () => true;
      view.rerender(
        <DocumentsView
          documents={DOCUMENTS}
          filterCategory="all"
          filterText=""
          groupBy={groupBy}
          storageKey="my-tasks"
          treeData={assignedTree()}
          visibleColumns={[DocumentColumn.Type]}
        />
      );
      expect(selectedRowIds()).toEqual([PARENT.id, SOLO.id]);
    }
  );

  it("opens the rail-off bar with the same actions the flat tabs offer", () => {
    const flat = renderTab("documents", GroupByMode.None);
    fireEvent.click(rowCheckbox(PARENT.id));
    const flatActions = barActionNames(1);
    flat.unmount();

    renderTab("all", GroupByMode.None);
    fireEvent.click(rowCheckbox(PARENT.id));

    expect(barActionNames(1)).toEqual(flatActions);
    expect(flatActions).toContain(MOVE_TO_PROJECT_BULK_ACTION_LABEL);
    expect(screen.getByTestId("bulk-actions")).toHaveTextContent(PARENT.id);
  });

  it("opens the rail with the All-tab selection when the rail flag is on", () => {
    mocks.flags.add(ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY);
    renderTab("all", GroupByMode.None);

    fireEvent.click(rowCheckbox(CHILD.id));

    expect(screen.getByTestId("bulk-rail")).toHaveTextContent(CHILD.id);
  });

  it("gives the narrow-viewport All tab the same selection controls as a flat tab", () => {
    restoreViewport = stubResponsiveNarrowViewport(true).restore;

    const flat = renderTab("documents", GroupByMode.None);
    const flatShape = [rowCheckboxIds(), selectAllCheckboxes().length];
    flat.unmount();
    renderTab("all", GroupByMode.None);

    expect([rowCheckboxIds(), selectAllCheckboxes().length]).toEqual(flatShape);
    expect(selectAllCheckboxes()).toHaveLength(1);
  });
});
