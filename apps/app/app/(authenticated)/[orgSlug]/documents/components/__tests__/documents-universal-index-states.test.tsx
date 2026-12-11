import { DocumentType } from "@repo/api/src/types/document";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { createWrapper } from "@repo/app/shared/test-utils";
import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@repo/design-system/components/ui/table-page-size-select";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  useDocuments: vi.fn(),
  keysetRead: vi.fn(),
  useDocumentsPage: vi.fn(),
  useUpdateDocument: vi.fn(),
  useDeleteRowItem: vi.fn(),
  useOrgUsersAsPopoverUsers: vi.fn(),
  useColumnVisibility: vi.fn(),
  useScrollRestore: vi.fn(),
  useViewStatePersistence: vi.fn(),
  documentsViewProps: vi.fn(),
}));
function pagedReadDisabled() {
  return {
    data: undefined,
    isLoading: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  };
}

vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagGate: mocks.useFeatureFlagGate,
  })
);
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useDocuments: mocks.useDocuments,
  useDocumentsPage: mocks.useDocumentsPage,
  useUpdateDocument: mocks.useUpdateDocument,
}));
vi.mock(
  "@repo/app/documents/hooks/use-documents-universal-keyset-read",
  () => ({
    useDocumentsUniversalKeysetRead: mocks.keysetRead,
  })
);
vi.mock(
  "@repo/app/documents/components/index/documents-keyset-paged-props",
  async (original) => ({
    ...(await original<Record<string, unknown>>()),
    useReportedDocumentsKeysetState: () => [
      { filters: { mineOnly: false } },
      vi.fn(),
    ],
  })
);
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: vi.fn(), post: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: mocks.useDeleteRowItem,
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: mocks.useOrgUsersAsPopoverUsers,
  useOrgUsersPopoverQuery: () => ({
    users: mocks.useOrgUsersAsPopoverUsers(),
    isLoading: false,
  }),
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
    sortBy: SortKey.StackRank,
    sortDir: "asc",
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
import { noResultsTitle } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";

const DOC = {
  id: "doc-1",
  slug: "DOC-1",
  type: DocumentType.Doc,
  title: "Incident runbook",
  projectId: null,
};

const BLOCKING_ERROR_TITLE = "Couldn't load documents";
const FIRST_USE_EMPTY_TITLE = "No documents yet";
const NO_RESULTS_TITLE = noResultsTitle("documents");
const STALE_NOTICE = /last loaded documents/i;

type ReadShape = {
  data?: unknown[];
  isLoading?: boolean;
  isFetching?: boolean;
  isError?: boolean;
  refetch?: () => void;
};

function givenRead(read: ReadShape) {
  mocks.keysetRead.mockReturnValue({
    read: {
      documents: read.data ?? [],
      isLoading: read.isLoading ?? false,
      isFetching: read.isFetching ?? false,
      isError: read.isError ?? false,
      refetch: read.refetch ?? vi.fn(),
    },
    request: { scope: {}, expression: {} },
    hasData: !read.isLoading,
    hasMore: false,
    total: read.data?.length ?? 0,
  });
  mocks.useDocuments.mockReturnValue({
    data: read.data ?? [],
    isLoading: read.isLoading ?? false,
    isFetching: read.isFetching ?? false,
    isError: read.isError ?? false,
    refetch: read.refetch ?? vi.fn(),
  });
}

function givenStoredDefaults() {
  mocks.useViewStatePersistence.mockImplementation(
    (_key: string | null, initial: unknown) => [initial, vi.fn(), vi.fn()]
  );
}

function tableLoadingProp(): boolean | undefined {
  const props = mocks.documentsViewProps.mock.calls.at(-1)?.[0] as
    | { isLoading?: boolean }
    | undefined;
  return props?.isLoading;
}

describe("Documents index six states after rollout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useDocumentsPage.mockReturnValue(pagedReadDisabled());
    mocks.useFeatureFlagGate.mockReturnValue({
      enabled: false,
      isReady: true,
    });
    givenRead({ data: [DOC] });
    mocks.useUpdateDocument.mockReturnValue({ mutate: vi.fn() });
    mocks.useDeleteRowItem.mockReturnValue(vi.fn());
    mocks.useOrgUsersAsPopoverUsers.mockReturnValue([]);
    mocks.useColumnVisibility.mockReturnValue({
      visibility: {},
      userVisibility: {},
      visibleColumns: [DocumentColumn.Assignee, DocumentColumn.Updated],
      toggleColumn: vi.fn(),
      reorderColumns: vi.fn(),
    });
    mocks.useScrollRestore.mockReturnValue({ clearPosition: vi.fn() });
    givenStoredDefaults();
  });

  it("shows the table as loading, and no count or zero-state, while the first read is open", () => {
    givenRead({ data: [], isLoading: true, isFetching: true });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByTestId("documents-view-loading")).toBeInTheDocument();
    expect(tableLoadingProp()).toBe(true);
    expect(screen.queryByText(FIRST_USE_EMPTY_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByText(NO_RESULTS_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByText(BLOCKING_ERROR_TITLE)).not.toBeInTheDocument();
  });

  it("still shows loading, not zero, when a refetch is open over an empty cache", () => {
    givenRead({ data: [], isLoading: false, isFetching: true });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByTestId("documents-view-loading")).toBeInTheDocument();
    expect(screen.queryByText(FIRST_USE_EMPTY_TITLE)).not.toBeInTheDocument();
  });

  it("renders a settled populated read as the table alone, with no notice", () => {
    givenRead({ data: [DOC] });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByTestId("documents-view")).toBeInTheDocument();
    expect(
      screen.queryByTestId("documents-view-loading")
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(FIRST_USE_EMPTY_TITLE)).not.toBeInTheDocument();
  });

  it("names the first-use empty state when the organization genuinely has none", () => {
    givenRead({ data: [] });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText(FIRST_USE_EMPTY_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NO_RESULTS_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByTestId("documents-view")).not.toBeInTheDocument();
  });

  it("blocks with a retry when the read failed and nothing is cached", async () => {
    const refetch = vi.fn();
    givenRead({ data: [], isError: true, refetch });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByText(BLOCKING_ERROR_TITLE)).toBeInTheDocument();
    expect(screen.queryByTestId("documents-view")).not.toBeInTheDocument();
    expect(screen.getByTestId("toolbar")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps usable rows and says the refresh failed, rather than blanking or staying silent", async () => {
    const refetch = vi.fn();
    givenRead({ data: [DOC], isError: true, refetch });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(screen.getByTestId("documents-view")).toBeInTheDocument();
    expect(screen.queryByText(BLOCKING_ERROR_TITLE)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(STALE_NOTICE);

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("does not report a failed refresh as loading, even while a retry is in flight", () => {
    givenRead({ data: [DOC], isError: true, isFetching: true });
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });

    expect(tableLoadingProp()).toBe(false);
    expect(
      screen.queryByTestId("documents-view-loading")
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(STALE_NOTICE);
  });
});
