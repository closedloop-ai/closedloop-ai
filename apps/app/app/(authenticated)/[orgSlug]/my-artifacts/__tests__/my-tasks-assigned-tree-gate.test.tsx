import { fireEvent, render, screen } from "@testing-library/react";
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
  postHogLive: true,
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
  get postHogFeatureFlagsEnabled() {
    return mocks.postHogLive;
  },
  useFeatureFlagsLoaded: mocks.useFeatureFlagsLoaded,
  usePostHogDistinctId: mocks.usePostHogDistinctId,
  useFeatureFlag: () => undefined,
}));
vi.mock("@repo/auth/client", () => ({
  useUser: mocks.useUser,
}));

import { DocumentType } from "@repo/api/src/types/document";
import MyTasksPage from "../page";
import {
  docsResult,
  fakeMyTasksRememberedView,
  setBaseMocks,
} from "./my-tasks-page-test-harness";

describe("MyTasksPage assigned-artifact-tree endpoint (FEA-1651)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabledFeatureFlags.clear();
    mocks.isFeatureFlagGateReady = true;
    mocks.postHogLive = true;
    setBaseMocks(mocks);
    mocks.useCurrentUser.mockReturnValue({
      data: { id: "user-1" },
      isLoading: false,
      refetch: mocks.refetchCurrentUser,
    });
    mocks.useDocumentsPage.mockReturnValue(docsResult());
  });

  function assignedEnabled(): boolean | undefined {
    return mocks.useAssignedArtifactTree.mock.calls.at(-1)?.[1]?.enabled;
  }

  it("reads the assigned-tree endpoint at default config, with no flag seeded", () => {
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: { nodes: [], externalParents: [] },
      isLoading: false,
      isError: false,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);

    expect(assignedEnabled()).toBe(true);
    expect(mocks.useAssignedArtifactTree.mock.calls.at(-1)?.[0]).toBe("user-1");
  });

  it("keeps the isListView gate: the tree read is not enabled in card view", () => {
    mocks.useMyTasksRememberedView.mockImplementation(
      fakeMyTasksRememberedView("card")
    );

    render(<MyTasksPage />);

    expect(assignedEnabled()).toBe(false);
  });

  it("surfaces an assigned-tree read failure through the same degraded-stream path", () => {
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: null,
      isLoading: false,
      isError: true,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);

    expect(screen.getByText("Couldn't load your artifacts")).toBeTruthy();
    expect(screen.queryByTestId("empty-state")).toBeNull();
  });

  it("ignores a truncated tree walk on a flat tab, which does not read the tree", () => {
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({
        data: [{ id: "doc-0", type: DocumentType.Feature }],
        total: 1,
        hasMore: false,
      })
    );
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: {
        nodes: [],
        externalParents: [],
        truncation: {
          anchorsIncluded: 500,
          anchorsMatchedAtLeast: 501,
          reasons: ["anchor_cap"],
        },
      },
      isLoading: false,
      isError: false,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);
    fireEvent.click(screen.getByText("Issues"));

    expect(
      screen.queryByText(
        "Only your first 500 tasks were expanded into the tree."
      )
    ).toBeNull();
    expect(mocks.useAssignedArtifactTree).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: false })
    );
  });

  it("retries the tree stream from Try again, not only the documents read", () => {
    mocks.useAssignedArtifactTree.mockReturnValue({
      data: null,
      isLoading: false,
      isError: true,
      refetch: mocks.refetchAssignedArtifactTree,
    });

    render(<MyTasksPage />);
    fireEvent.click(screen.getByText("Try again"));

    expect(mocks.refetchAssignedArtifactTree).toHaveBeenCalled();
  });
});
