import { DocumentType } from "@repo/api/src/types/document";
import { createWrapper } from "@repo/app/shared/test-utils";
import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@repo/design-system/components/ui/table-page-size-select";
import { act, render } from "@testing-library/react";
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
  useDocumentsPage: vi.fn(),
  useUpdateDocument: vi.fn(),
  useDeleteRowItem: vi.fn(),
  useOrgUsersAsPopoverUsers: vi.fn(),
  useColumnVisibility: vi.fn(),
  useScrollRestore: vi.fn(),
  useViewStatePersistence: vi.fn(),
  documentsViewProps: vi.fn(),
  sort: { sortBy: null as string | null, sortDir: "asc" },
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

const DOC = {
  id: "doc-1",
  type: DocumentType.Doc,
  title: "Runbook",
  projectId: null,
};

describe("Documents index summary population", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useDocumentsPage.mockReturnValue(pagedReadDisabled());
    mocks.useFeatureFlagGate.mockReturnValue({ enabled: false, isReady: true });
    mocks.useDocuments.mockReturnValue({
      data: [DOC],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    });
    mocks.useUpdateDocument.mockReturnValue({ mutate: vi.fn() });
    mocks.useDeleteRowItem.mockReturnValue(vi.fn());
    mocks.useOrgUsersAsPopoverUsers.mockReturnValue([]);
    mocks.useViewStatePersistence.mockImplementation(
      (_key: string | null, initial: unknown) => [initial, vi.fn(), vi.fn()]
    );
  });

  it("keeps page and summary populations aligned when only recency changes", () => {
    render(<DocumentsIndexView />, {
      wrapper: createWrapper(),
    });
    const props = mocks.documentsViewProps.mock.calls.at(-1)?.[0] as {
      onRecencyDaysChange: (days: number | undefined) => void;
    };
    act(() => props.onRecencyDaysChange(90));
    expect(
      mocks.documentsViewProps.mock.calls.at(-1)?.[0].searchParams.recencyDays
    ).toBe(90);
    act(() => props.onRecencyDaysChange(undefined));
    expect(
      mocks.documentsViewProps.mock.calls.at(-1)?.[0].searchParams
    ).not.toHaveProperty("recencyDays");
  });
});
