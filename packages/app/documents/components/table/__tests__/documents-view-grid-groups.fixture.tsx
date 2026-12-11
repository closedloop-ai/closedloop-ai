import { DocumentStatus } from "@repo/api/src/types/document";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { DocumentsView as DocumentsViewComponent } from "@repo/app/documents/components/table/documents-view";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { type Mock, vi } from "vitest";

const mocks: {
  toggleGroup: Mock;
  toggleTreeGroup: Mock;
  useProjectTree: Mock;
  useProjectTreeExpansionBatch: Mock;
  useFeatureFlagEnabled: Mock;
  useFeatureFlagEnabledOptional: Mock;
  useSortParams: Mock;
  useGroupExpansion: Mock;
  useMergeDocuments: Mock;
  useStackRanking: Mock;
  useContextGroupExpansion: Mock;
} = vi.hoisted(() => ({
  toggleGroup: vi.fn(),
  toggleTreeGroup: vi.fn(),
  useProjectTree: vi.fn(),
  useProjectTreeExpansionBatch: vi.fn(),
  useFeatureFlagEnabled: vi.fn(),
  useFeatureFlagEnabledOptional: vi.fn(),
  useSortParams: vi.fn(),
  useGroupExpansion: vi.fn(),
  useMergeDocuments: vi.fn(),
  useStackRanking: vi.fn(),
  useContextGroupExpansion: vi.fn(),
}));

export { mocks };

export const DocumentsView = DocumentsViewComponent;

let restoreViewport: (() => void) | undefined;

vi.mock("@repo/app/projects/hooks/use-project-tree", () => ({
  useProjectTree: mocks.useProjectTree,
  useProjectTreeExpansionBatch: mocks.useProjectTreeExpansionBatch,
}));
vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagEnabled: mocks.useFeatureFlagEnabled,
    useFeatureFlagEnabledOptional: mocks.useFeatureFlagEnabledOptional,
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: mocks.useSortParams,
}));
vi.mock("@repo/app/shared/hooks/use-group-expansion", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGroupExpansion: mocks.useGroupExpansion,
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useMergeDocuments: mocks.useMergeDocuments,
}));
vi.mock("@repo/app/documents/components/table/documents-bulk-actions", () => ({
  DocumentsBulkActions: () => null,
}));
vi.mock("@repo/app/documents/hooks/use-stack-ranking", () => ({
  useStackRanking: mocks.useStackRanking,
}));
vi.mock("@repo/app/documents/hooks/use-context-group-expansion", () => ({
  useContextGroupExpansion: mocks.useContextGroupExpansion,
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/acme${path}`,
}));
vi.mock("@repo/app/documents/components/favorite-button", () => ({
  FavoriteButton: () => <button aria-label="Favorite" type="button" />,
}));
vi.mock("@repo/app/documents/components/table/cells/name-cell", () => ({
  NameCell: ({
    isSelected,
    item,
    onSelectionChange,
  }: {
    isSelected?: boolean;
    item: { data: { id: string } };
    onSelectionChange?: (
      id: string,
      checked: boolean,
      modifiers?: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }
    ) => void;
  }) => (
    <button
      data-testid="grid-lead"
      onClick={(event) => onSelectionChange?.(item.data.id, !isSelected, event)}
      type="button"
    >
      {item.data.id}
    </button>
  ),
}));
vi.mock(
  "@repo/app/documents/components/table/document-row",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/documents/components/table/document-row")
      >();
    return {
      ...actual,
      DocumentRow: ({ item }: { item: { data: { id: string } } }) => (
        <div data-testid="document-row">{item.data.id}</div>
      ),
      useDocumentRowHref: () => () => null,
    };
  }
);

export const PAGE_DOCUMENTS = [
  makeArtifact({ id: "draft-a", status: DocumentStatus.Draft }),
  makeArtifact({ id: "review-a", status: DocumentStatus.InReview }),
  makeArtifact({ id: "review-b", status: DocumentStatus.InReview }),
];

export const BASE_PROPS = {
  documents: PAGE_DOCUMENTS,
  filterCategory: "all" as const,
  filterText: "",
  groupBy: GroupByMode.Status,
  storageKey: "test",
  visibleColumns: [DocumentColumn.Type],
};

export const FLAT_CATEGORY_PROPS = {
  ...BASE_PROPS,
  filterCategory: "documents" as const,
};

export function emptyTree(): ProjectTreeResponse {
  return { externalParents: [], nodes: [] };
}

export function stubNarrowViewport(): void {
  restoreViewport = stubResponsiveNarrowViewport(true).restore;
}

export function resetGridViewMocks(): void {
  vi.clearAllMocks();
  mocks.useProjectTree.mockReturnValue({ data: undefined, isLoading: false });
  mocks.useProjectTreeExpansionBatch.mockReturnValue([]);
  mocks.useFeatureFlagEnabled.mockReturnValue(false);
  mocks.useFeatureFlagEnabledOptional.mockReturnValue(false);
  mocks.useSortParams.mockReturnValue({
    clearPersistedSort: vi.fn(),
    clearSort: vi.fn(),
    setSort: vi.fn(),
    sortBy: null,
    sortDir: "asc",
  });
  mocks.useGroupExpansion.mockReturnValue({
    isExpanded: () => true,
    toggleGroup: mocks.toggleGroup,
  });
  mocks.useMergeDocuments.mockReturnValue({ mutateAsync: vi.fn() });
  mocks.useStackRanking.mockReturnValue({
    handleDragEnd: vi.fn(),
    isDndEnabled: false,
    isRankableMenuItem: () => false,
    moveToBottom: vi.fn(),
    moveToTop: vi.fn(),
    rankItemIds: [],
    rankInteractionMode: "disabledGrouped",
  });
  mocks.useContextGroupExpansion.mockReturnValue({
    isTreeGroupExpanded: () => true,
    toggleTreeGroup: mocks.toggleTreeGroup,
  });
}

export function restoreGridViewMocks(): void {
  restoreViewport?.();
  restoreViewport = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
}
