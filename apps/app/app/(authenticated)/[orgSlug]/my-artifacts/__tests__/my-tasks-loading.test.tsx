import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useCurrentUser: vi.fn(),
  useDocumentsPage: vi.fn(),
  useUpdateDocument: vi.fn(),
  useProjects: vi.fn(),
  useAssignedArtifactTree: vi.fn(),
  useFeatureFlagEnabled: vi.fn(),
  useFeatureFlagsLoaded: vi.fn(),
  usePostHogDistinctId: vi.fn(),
  useUser: vi.fn(),
  refetchCurrentUser: vi.fn(),
  refetchAssignedArtifactTree: vi.fn(),
  useFavoriteArtifacts: vi.fn(),
  useProjectFilters: vi.fn(),
  useFilterCurrentUser: vi.fn(),
  useGroupBy: vi.fn(),
  useDeleteRowItem: vi.fn(),
  useColumnVisibility: vi.fn(),
  useOrgUsersAsPopoverUsers: vi.fn(),
  useLocalStorageState: vi.fn(),
  useMyTasksRememberedView: vi.fn(),
  useViewStatePersistence: vi.fn(),
  useScrollRestore: vi.fn(),
  isDocumentRowItem: vi.fn(),
  enabledFeatureFlags: new Set<string>(),
  isFeatureFlagGateReady: true,
  apiGet: vi.fn(),
}));

vi.mock("@repo/app/documents/components/table/documents-view", () => ({
  DocumentsView: ({ isLoading }: { isLoading?: boolean }) => (
    <div
      data-loading={isLoading ? "true" : "false"}
      data-testid="documents-view"
    />
  ),
}));
vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: () => <div data-testid="header" />,
}));
vi.mock("../../../components/onboarding-checklist", () => ({
  OnboardingChecklist: () => null,
}));
vi.mock("../../../components/invite-spotlight-host", () => ({
  InviteSpotlightHost: () => null,
}));
vi.mock("../components/my-tasks-empty-state", () => ({
  MyTasksEmptyState: () => <div data-testid="empty-state" />,
}));
vi.mock("../components/my-tasks-kanban", () => ({
  MyTasksKanban: () => <div data-testid="kanban" />,
}));
vi.mock("@repo/app/documents/components/table/document-table-toolbar", () => ({
  DocumentTableToolbar: ({
    activeFiltersBarProps,
    leadingContent,
  }: {
    activeFiltersBarProps?: { extraChips?: ReactNode };
    leadingContent?: ReactNode;
  }) => (
    <div data-testid="toolbar">
      {activeFiltersBarProps?.extraChips}
      {leadingContent}
    </div>
  ),
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: mocks.useCurrentUser,
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocumentsPage: mocks.useDocumentsPage,
  useUpdateDocument: mocks.useUpdateDocument,
  documentsPageQueryKey: (params: unknown) => ["documents", "list", params],
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjects: mocks.useProjects,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.apiGet }),
}));
vi.mock("@repo/app/projects/hooks/use-assigned-artifact-tree", () => ({
  useAssignedArtifactTree: mocks.useAssignedArtifactTree,
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: mocks.useFavoriteArtifacts,
}));
vi.mock("@repo/app/documents/hooks/use-project-filters", () => ({
  useProjectFilters: mocks.useProjectFilters,
}));
vi.mock("@repo/app/shared/hooks/use-filter-current-user", () => ({
  useFilterCurrentUser: mocks.useFilterCurrentUser,
}));
vi.mock("@repo/app/documents/hooks/use-group-by", () => ({
  useGroupBy: mocks.useGroupBy,
}));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: mocks.useDeleteRowItem,
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: mocks.useOrgUsersAsPopoverUsers,
}));
vi.mock("@repo/app/shared/hooks/use-column-visibility", () => ({
  useColumnVisibility: mocks.useColumnVisibility,
  MY_TASKS_DEFAULT_COLUMNS: ["type"],
  DocumentColumn: { Type: "type" },
}));
vi.mock("@repo/app/shared/hooks/use-local-storage-state", () => ({
  useLocalStorageState: mocks.useLocalStorageState,
}));
vi.mock("@repo/app/my-tasks/lib/my-tasks-remembered-view", () => ({
  useMyTasksRememberedView: mocks.useMyTasksRememberedView,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", () => ({
  useViewStatePersistence: mocks.useViewStatePersistence,
}));
vi.mock("@repo/app/shared/hooks/use-scroll-restore", () => ({
  useScrollRestore: mocks.useScrollRestore,
}));
vi.mock("@repo/app/documents/components/table/row-type-registry", () => ({
  isDocumentRowItem: mocks.isDocumentRowItem,
}));
vi.mock("@repo/app/documents/lib/document-filter", () => ({
  matchesFilter: () => true,
}));
vi.mock("@repo/app/documents/lib/document-navigation", () => ({
  isNavigableDocument: () => true,
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ replace: vi.fn() }),
}));
vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/my-artifacts",
}));
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: mocks.useFeatureFlagEnabled,
  useFeatureFlagEnabledOptional: mocks.useFeatureFlagEnabled,
  useFeatureFlagGate: (key: string) => ({
    enabled: mocks.useFeatureFlagEnabled(key),
    isReady: mocks.isFeatureFlagGateReady,
  }),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: mocks.useFeatureFlagEnabled(key),
    isReady: mocks.isFeatureFlagGateReady,
  }),
}));
vi.mock("@repo/analytics/client", () => ({
  postHogFeatureFlagsEnabled: true,
  useFeatureFlagsLoaded: mocks.useFeatureFlagsLoaded,
  usePostHogDistinctId: mocks.usePostHogDistinctId,
  useFeatureFlag: () => undefined,
}));
vi.mock("@repo/auth/client", () => ({
  useUser: mocks.useUser,
}));

import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
  type DocumentListPage,
  DocumentListRecency,
  DocumentType,
} from "@repo/api/src/types/document";
import { MY_TASKS_RECENCY_CHIP_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import MyTasksPage from "../page";

function optionsReadCall():
  | { params: Record<string, unknown>; options: Record<string, unknown> }
  | undefined {
  for (const call of [...mocks.useDocumentsPage.mock.calls].reverse()) {
    const options = call[1] as Record<string, unknown> | undefined;
    if (options?.placeholderData !== undefined) {
      return { options, params: call[0] as Record<string, unknown> };
    }
  }
  return undefined;
}

function optionsReadParams(): Record<string, unknown> {
  const call = optionsReadCall();
  if (!call) {
    throw new Error(
      "the options/card GET /documents read was never issued (no call carried placeholderData)"
    );
  }
  return call.params;
}

import {
  buildDocumentListPage,
  docsResult,
  fakeMyTasksRememberedView,
  serverPagedTreeResult,
  setBaseMocks,
} from "./my-tasks-page-test-harness";

describe("MyTasksPage list-view loading treatment (FEA-3938)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabledFeatureFlags.clear();
    mocks.isFeatureFlagGateReady = true;
    setBaseMocks(mocks);
  });

  it("renders the DocumentsView loading branch and NOT the empty state while the current user is still resolving (disabled-query window)", () => {
    mocks.useCurrentUser.mockReturnValue({ data: undefined, isLoading: true });
    mocks.useDocumentsPage.mockReturnValue(docsResult());

    render(<MyTasksPage />);

    const view = screen.getByTestId("documents-view");
    expect(view.getAttribute("data-loading")).toBe("true");
    expect(screen.queryByTestId("empty-state")).toBeNull();
  });

  it("renders the DocumentsView loading branch and NOT the empty state while the artifacts query is fetching", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult({ isLoading: true }));

    render(<MyTasksPage />);

    const view = screen.getByTestId("documents-view");
    expect(view.getAttribute("data-loading")).toBe("true");
    expect(screen.queryByTestId("empty-state")).toBeNull();
  });

  it("renders the loading branch and NOT the empty state or a blank gap while the projects list is still loading (zero tasks, user/artifacts settled)", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult());
    mocks.useProjects.mockReturnValue({ data: [], isLoading: true });

    render(<MyTasksPage />);

    const view = screen.getByTestId("documents-view");
    expect(view.getAttribute("data-loading")).toBe("true");
    expect(screen.queryByTestId("empty-state")).toBeNull();
  });

  it("renders the empty state (not the table) once loading settles with zero tasks", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult());

    render(<MyTasksPage />);

    expect(screen.getByTestId("empty-state")).toBeTruthy();
    expect(screen.queryByTestId("documents-view")).toBeNull();
  });

  it("renders the table with data (loading=false) once tasks resolve", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: [{ id: "doc-1" }] })
    );

    render(<MyTasksPage />);

    const view = screen.getByTestId("documents-view");
    expect(view.getAttribute("data-loading")).toBe("false");
    expect(screen.queryByTestId("empty-state")).toBeNull();
  });

  it("holds the loading branch (not the empty state) during a stale-cache refetch with zero rows (isFetching, isLoading=false)", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ isLoading: false, isFetching: true })
    );

    render(<MyTasksPage />);

    const view = screen.getByTestId("documents-view");
    expect(view.getAttribute("data-loading")).toBe("true");
    expect(screen.queryByTestId("empty-state")).toBeNull();
  });

  it("renders the empty state (not the table) for a branch-only user: zero documents and a tree holding only a branch and its sessions (ISS-12463)", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult());
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: {
        nodes: [
          {
            root: { id: "b-1", type: ArtifactType.Branch },
            children: [
              { id: "s-1", type: ArtifactType.Session, parentId: "b-1" },
              { id: "s-2", type: ArtifactType.Session, parentId: "b-1" },
            ],
          },
        ],
        externalParents: [],
      },
      isLoading: false,
      isError: false,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);

    expect(screen.getByTestId("empty-state")).toBeTruthy();
    expect(screen.queryByTestId("documents-view")).toBeNull();
  });

  it("renders a degraded error state (not a partial total) when the tree read fails", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: [{ id: "doc-1" }] })
    );
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);

    expect(screen.getByText("Couldn't load your artifacts")).toBeTruthy();
    expect(screen.queryByTestId("empty-state")).toBeNull();
    expect(screen.queryByTestId("documents-view")).toBeNull();
  });

  it("renders a degraded error state (not the empty state) when the artifacts read fails", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult({ isError: true }));

    render(<MyTasksPage />);

    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText("Couldn't load your artifacts")).toBeTruthy();
    expect(screen.queryByTestId("empty-state")).toBeNull();
    expect(screen.queryByTestId("documents-view")).toBeNull();
  });

  it("card Try again refetches its failed documents exactly once without automatic tree recovery", async () => {
    const refetchCurrentUser = vi.fn();
    const refetchArtifacts = vi.fn().mockResolvedValue({
      isSuccess: true,
      data: buildDocumentListPage({ items: [] }),
    });
    mocks.useMyTasksRememberedView.mockImplementation(
      fakeMyTasksRememberedView("card")
    );
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
      refetch: refetchCurrentUser,
    });
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ isError: true, refetch: refetchArtifacts })
    );

    render(<MyTasksPage />);
    expect(refetchArtifacts).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await Promise.resolve();
    });

    expect(refetchCurrentUser).toHaveBeenCalledTimes(1);
    expect(refetchArtifacts).toHaveBeenCalledTimes(1);
  });

  it("retry refetches both the user AND the artifacts read when a valid assignee exists (artifacts failure)", () => {
    const refetchCurrentUser = vi.fn();
    const refetchArtifacts = vi.fn();
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
      refetch: refetchCurrentUser,
    });
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ isError: true, refetch: refetchArtifacts })
    );

    render(<MyTasksPage />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(refetchCurrentUser).toHaveBeenCalledTimes(1);
    expect(refetchArtifacts).toHaveBeenCalledTimes(1);
  });

  it("renders a degraded error state (not the empty state) when the current-user read fails", () => {
    mocks.useCurrentUser.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult());

    render(<MyTasksPage />);

    expect(screen.getByText("Couldn't load your artifacts")).toBeTruthy();
    expect(screen.queryByTestId("empty-state")).toBeNull();
    expect(screen.queryByTestId("documents-view")).toBeNull();
  });

  it.each(["list", "card"] as const)(
    "retry in %s routes to the failed user query and does NOT refetch documents while the assignee is null (codex P2)",
    (view) => {
      mocks.useMyTasksRememberedView.mockImplementation(
        fakeMyTasksRememberedView(view)
      );
      const refetchCurrentUser = vi.fn();
      const refetchArtifacts = vi.fn();
      mocks.useCurrentUser.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
        refetch: refetchCurrentUser,
      });
      mocks.useDocumentsPage.mockReturnValue(
        docsResult({ refetch: refetchArtifacts })
      );

      render(<MyTasksPage />);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));

      expect(refetchCurrentUser).toHaveBeenCalledTimes(1);
      expect(refetchArtifacts).not.toHaveBeenCalled();
    }
  );
});

describe("MyTasksPage pagination footer (ISS-4466)", () => {
  const PAGE_SIZE = 50;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabledFeatureFlags.clear();
    mocks.isFeatureFlagGateReady = true;
    setBaseMocks(mocks);
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
  });

  function pageOf(count: number) {
    return Array.from({ length: count }, (_u, i) => ({ id: `doc-${i}` }));
  }

  function issuePageOf(count: number) {
    return Array.from({ length: count }, (_u, i) => ({
      id: `doc-${i}`,
      type: DocumentType.Feature,
    }));
  }

  it("shows an honest range readout of the full task total for a single page", () => {
    mocks.useDocumentsPage.mockReturnValue(docsResult({ data: pageOf(30) }));
    mocks.useAssignedArtifactTree.mockReturnValue(serverPagedTreeResult(30));

    render(<MyTasksPage />);

    expect(
      screen.getByText((content) => content.startsWith("Showing 1-30 of 30"))
    ).toBeTruthy();
  });

  it("caps the visible range at the page size and exposes page controls when the total exceeds one page", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: pageOf(PAGE_SIZE + 1) })
    );
    mocks.useAssignedArtifactTree.mockReturnValue(
      serverPagedTreeResult(PAGE_SIZE, { total: PAGE_SIZE + 1 })
    );

    render(<MyTasksPage />);

    expect(
      screen.getByText((content) =>
        content.startsWith(`Showing 1-${PAGE_SIZE} of ${PAGE_SIZE + 1}`)
      )
    ).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("does not render the removed truncation notice wording", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: pageOf(PAGE_SIZE + 1) })
    );

    render(<MyTasksPage />);

    expect(
      screen.queryByText("most recently created tasks.", { exact: false })
    ).toBeNull();
  });

  it("publishes the server's exact total on a flat tab, with no floor marker", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: issuePageOf(PAGE_SIZE), total: 1204, hasMore: true })
    );

    render(<MyTasksPage />);
    fireEvent.click(screen.getByText("Issues"));

    expect(
      screen.getByText((content) =>
        content.startsWith(`Showing 1-${PAGE_SIZE} of 1,204 `)
      )
    ).toBeTruthy();
    expect(
      screen.queryByText((content) => content.includes("1,204+"))
    ).toBeNull();
    expect(
      screen.queryByText("Counted from the first 500 assigned artifacts.")
    ).toBeNull();
    expect(
      screen.queryByText("Only the first 500 of 1,204 are loaded.")
    ).toBeNull();
    expect(
      screen.queryByText("Only the first 500 tasks are shown.")
    ).toBeNull();
  });

  it("states a plain total (no floor marker or note) when the whole assigned set was loaded", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: pageOf(PAGE_SIZE + 1), total: PAGE_SIZE + 1 })
    );
    mocks.useAssignedArtifactTree.mockReturnValue(
      serverPagedTreeResult(PAGE_SIZE, { total: PAGE_SIZE + 1 })
    );

    render(<MyTasksPage />);

    expect(
      screen.getByText((content) =>
        content.startsWith(`Showing 1-${PAGE_SIZE} of ${PAGE_SIZE + 1} `)
      )
    ).toBeTruthy();
    expect(
      screen.queryByText((content) => content.startsWith("Counted from "))
    ).toBeNull();
  });

  it("requests only a screen-sized page in CARD view — the bound that stops the FEA-4373 crash (ISS-4576)", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: pageOf(PAGE_SIZE), total: 1204, hasMore: true })
    );
    mocks.useMyTasksRememberedView.mockImplementation(
      fakeMyTasksRememberedView("card")
    );

    render(<MyTasksPage />);

    expect(optionsReadParams()).toEqual(
      expect.objectContaining({ limit: PAGE_SIZE, offset: 0 })
    );
  });

  it.each([
    { isPlaceholderData: true, locked: "true" },
    { isPlaceholderData: false, locked: "false" },
  ])(
    "DT-25 card view pager is locked while the page read is a placeholder ($isPlaceholderData)",
    ({ isPlaceholderData, locked }) => {
      mocks.useDocumentsPage.mockReturnValue({
        ...docsResult({ data: pageOf(PAGE_SIZE), total: 1204, hasMore: true }),
        isPlaceholderData,
      });
      mocks.useMyTasksRememberedView.mockImplementation(
        fakeMyTasksRememberedView("card")
      );

      render(<MyTasksPage />);

      expect(
        screen.getByRole("link", { name: "Go to next page" })
      ).toHaveAttribute("aria-disabled", locked);
    }
  );

  it("keeps a same-size previous page mounted (control does not vanish) but drops a wider page across a view switch (crash guard)", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: pageOf(PAGE_SIZE + 1) })
    );

    render(<MyTasksPage />);

    const lastCall = optionsReadCall();
    if (!lastCall) {
      throw new Error("the options/card GET /documents read was never issued");
    }
    const options = lastCall.options;
    expect(options).toBeDefined();
    const placeholderData = options?.placeholderData as
      | ((
          previous: DocumentListPage | undefined
        ) => DocumentListPage | undefined)
      | undefined;
    expect(typeof placeholderData).toBe("function");

    const requestedLimit = lastCall.params.limit as number | undefined;
    expect(requestedLimit).toBeDefined();

    const sameSizePrevious = buildDocumentListPage({ limit: requestedLimit });
    expect(placeholderData?.(sameSizePrevious)).toBe(sameSizePrevious);

    const widerPrevious = buildDocumentListPage({
      limit: (requestedLimit ?? PAGE_SIZE) + 450,
    });
    expect(placeholderData?.(widerPrevious)).toBeUndefined();
  });

  it("withholds the honest 'of N' total while the tree stream is still loading (no partial count)", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: pageOf(PAGE_SIZE + 1) })
    );
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);

    expect(
      screen.queryByText((content) => content.startsWith("Showing "))
    ).toBeNull();
  });
});

describe("My Tasks recency window wiring (FEA-1626)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabledFeatureFlags.clear();
    mocks.isFeatureFlagGateReady = true;
    setBaseMocks(mocks);
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult());
  });

  it("sends neither narrowing param while the flag is off", () => {
    render(<MyTasksPage />);

    expect(optionsReadParams()).toEqual(
      expect.not.objectContaining({ recencyDays: expect.anything() })
    );
    expect(optionsReadParams()).toEqual(
      expect.not.objectContaining({
        includeArchivedProjects: expect.anything(),
      })
    );
  });

  it("asks the endpoint for the bounded window once the flag is on", () => {
    mocks.enabledFeatureFlags.add(MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY);

    render(<MyTasksPage />);

    expect(optionsReadParams()).toEqual(
      expect.objectContaining({
        recencyDays: DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
        includeArchivedProjects: false,
      })
    );
  });

  it("discloses the window as a removable filter chip, and drops it on remove", () => {
    mocks.enabledFeatureFlags.add(MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY);

    render(<MyTasksPage />);

    expect(screen.getByText(MY_TASKS_RECENCY_CHIP_LABEL)).toBeInTheDocument();
    const remove = screen.getByRole("button", {
      name: `Remove ${MY_TASKS_RECENCY_CHIP_LABEL} filter`,
    });

    fireEvent.click(remove);

    expect(optionsReadParams()).toEqual(
      expect.objectContaining({
        recencyDays: DocumentListRecency.All,
        includeArchivedProjects: true,
      })
    );
    expect(
      screen.queryByText(MY_TASKS_RECENCY_CHIP_LABEL)
    ).not.toBeInTheDocument();
  });

  it("renders no recency chip at all while the flag is off", () => {
    render(<MyTasksPage />);

    expect(
      screen.queryByText(MY_TASKS_RECENCY_CHIP_LABEL)
    ).not.toBeInTheDocument();
  });

  it("holds the documents read until the recency flag has resolved", () => {
    mocks.isFeatureFlagGateReady = false;

    render(<MyTasksPage />);

    expect(optionsReadCall()?.options).toEqual(
      expect.objectContaining({ enabled: false })
    );
  });

  it("issues the read once the flag resolves, with the enabled params", () => {
    mocks.enabledFeatureFlags.add(MY_TASKS_RECENCY_WINDOW_FEATURE_FLAG_KEY);
    mocks.isFeatureFlagGateReady = true;

    render(<MyTasksPage />);

    const call = optionsReadCall();
    expect(call?.params).toEqual(
      expect.objectContaining({
        recencyDays: DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
      })
    );
    expect(call?.options).toEqual(expect.objectContaining({ enabled: true }));
  });
});
