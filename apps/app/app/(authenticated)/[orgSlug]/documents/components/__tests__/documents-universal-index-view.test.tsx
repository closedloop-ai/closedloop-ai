import {
  DOCUMENTS_INDEX_SORT_KEY,
  DOCUMENTS_INDEX_STORAGE_KEY,
} from "@repo/app/documents/components/index/documents-index-keys";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { createWrapper } from "@repo/app/shared/test-utils";
import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@repo/design-system/components/ui/table-page-size-select";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/documents",
}));
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

const mocks = vi.hoisted(() => ({
  useFeatureFlagGate: vi.fn(),
  useUpdateDocument: vi.fn(),
  useDeleteRowItem: vi.fn(),
  useOrgUsersPopoverQuery: vi.fn(),
  useColumnVisibility: vi.fn(),
  useScrollRestore: vi.fn(),
  useViewStatePersistence: vi.fn(),
  documentsViewProps: vi.fn(),
  sort: { sortBy: null as string | null, sortDir: "asc" },
}));

vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagGate: mocks.useFeatureFlagGate,
  })
);
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useUpdateDocument: mocks.useUpdateDocument,
}));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: mocks.useDeleteRowItem,
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersPopoverQuery: mocks.useOrgUsersPopoverQuery,
}));
vi.mock("@repo/app/shared/hooks/use-column-visibility", async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  return { ...actual, useColumnVisibility: mocks.useColumnVisibility };
});
vi.mock("@repo/app/shared/hooks/use-scroll-restore", () => ({
  useScrollRestore: mocks.useScrollRestore,
}));
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    ...mocks.sort,
    setSort: vi.fn(),
    clearSort: vi.fn(),
    clearPersistedSort: vi.fn(),
  }),
}));
vi.mock("@repo/app/shared/hooks/use-table-page-size-options", () => ({
  useTablePageSizeOptions: (requested: number) => ({
    isExtendedLadderEnabled: false,
    isReady: true,
    options: TABLE_PAGE_SIZE_OPTIONS,
    pageSize: resolveLegalTablePageSize(requested, TABLE_PAGE_SIZE_OPTIONS),
  }),
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: vi.fn(), post: vi.fn() }),
}));
vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (baseKey: string) => `ns::${baseKey}`,
  useViewStateKeyResolution: (baseKey: string) => ({
    key: `ns::${baseKey}`,
    isReady: true,
  }),
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", () => ({
  useViewStatePersistence: mocks.useViewStatePersistence,
}));

vi.mock("@repo/app/documents/components/table/document-table-toolbar", () => ({
  DocumentTableToolbar: () => <div data-testid="toolbar" />,
}));
vi.mock("@repo/app/artifacts/components/artifact-list", async () => {
  const { DocumentsIndexHostProbe } = await import(
    "./documents-index-host-probe"
  );
  return {
    ArtifactList: (props: Parameters<typeof DocumentsIndexHostProbe>[0]) => (
      <DocumentsIndexHostProbe {...props} observe={mocks.documentsViewProps} />
    ),
  };
});

import { DocumentsUniversalIndexView as DocumentsIndexView } from "@repo/app/documents/components/index/documents-universal-index-view";

describe("ISS-9726 persisted view-state wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useFeatureFlagGate.mockReturnValue({ enabled: false, isReady: true });
    mocks.useUpdateDocument.mockReturnValue({ mutate: vi.fn() });
    mocks.useDeleteRowItem.mockReturnValue(vi.fn());
    mocks.useOrgUsersPopoverQuery.mockReturnValue({
      users: [],
      isLoading: false,
    });
    mocks.useColumnVisibility.mockReturnValue({
      visibility: {},
      userVisibility: {},
      visibleColumns: [DocumentColumn.Assignee, DocumentColumn.Updated],
      toggleColumn: vi.fn(),
      reorderColumns: vi.fn(),
    });
    mocks.useScrollRestore.mockReturnValue({ clearPosition: vi.fn() });
    mocks.useViewStatePersistence.mockReturnValue(["", vi.fn(), vi.fn()]);
  });

  it("hands the shared table the unscoped remembered keys and the namespaced expansion key", () => {
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(mocks.documentsViewProps).toHaveBeenCalledWith(
      expect.objectContaining({
        rememberedViewKey: DOCUMENTS_INDEX_STORAGE_KEY,
        sortPersistenceKey: DOCUMENTS_INDEX_SORT_KEY,
        storageKey: "ns::documents-index-artifacts",
      })
    );
  });

  it("passes the namespaced scroll key to the shared list", () => {
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(mocks.documentsViewProps).toHaveBeenCalledWith(
      expect.objectContaining({
        scrollRestoreKey: "ns::table:scroll:documents-index",
      })
    );
  });
});

describe("ISS-13102 retired search term", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useFeatureFlagGate.mockReturnValue({ enabled: false, isReady: true });
    mocks.useUpdateDocument.mockReturnValue({ mutate: vi.fn() });
    mocks.useDeleteRowItem.mockReturnValue(vi.fn());
    mocks.useOrgUsersPopoverQuery.mockReturnValue({
      users: [],
      isLoading: false,
    });
    mocks.useColumnVisibility.mockReturnValue({
      visibility: {},
      userVisibility: {},
      visibleColumns: [DocumentColumn.Assignee, DocumentColumn.Updated],
      toggleColumn: vi.fn(),
      reorderColumns: vi.fn(),
    });
    mocks.useScrollRestore.mockReturnValue({ clearPosition: vi.fn() });
    mocks.useViewStatePersistence.mockReturnValue([
      "runbook",
      vi.fn(),
      vi.fn(),
    ]);
  });

  it("does not read the stored search key", () => {
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(mocks.useViewStatePersistence).not.toHaveBeenCalledWith(
      "ns::table:search:documents-index",
      expect.anything()
    );
  });
});
