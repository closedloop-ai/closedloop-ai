import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { OWN_RECORD_KEY_SUFFIX } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CapturedToolbar = {
  leadingContent?: ReactNode;
  search: { filterText: string; onFilterTextChange: (text: string) => void };
  tableViewMenuProps: {
    onChangeGroupBy?: (mode: GroupByMode) => void;
    onChangeView: (view: "list" | "card") => void;
    onResetView: () => void;
    onToggle?: (column: string) => void;
    view: string;
  };
};
type CapturedListView = {
  filterCategory: string;
  filterText: string;
  groupBy: GroupByMode;
  onReorderColumns: (order: readonly string[]) => void;
  visibleColumns: readonly string[];
};

const mocks = vi.hoisted(() => ({
  captured: {} as {
    toolbar?: CapturedToolbar;
    listView?: CapturedListView;
  },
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
  useDeleteRowItem: vi.fn(),
  useOrgUsersAsPopoverUsers: vi.fn(),
  useScrollRestore: vi.fn(),
  isDocumentRowItem: vi.fn(),
  enabledFeatureFlags: new Set<string>(),
}));

vi.mock("@repo/app/documents/components/table/document-table-toolbar", () => ({
  DocumentTableToolbar: (props: CapturedToolbar) => {
    mocks.captured.toolbar = props;
    return <div>{props.leadingContent}</div>;
  },
}));
vi.mock("@repo/app/documents/components/table/documents-view", () => ({
  DocumentsView: (props: CapturedListView) => {
    mocks.captured.listView = props;
    return <div data-testid="documents-view" />;
  },
}));
vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: () => null,
}));
vi.mock("../../../components/onboarding-checklist", () => ({
  OnboardingChecklist: () => null,
}));
vi.mock("../../../components/invite-spotlight-host", () => ({
  InviteSpotlightHost: () => null,
}));
vi.mock("../components/my-tasks-empty-state", () => ({
  MyTasksEmptyState: () => null,
}));
vi.mock("../components/my-tasks-kanban", () => ({
  MyTasksKanban: () => null,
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
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: mocks.useDeleteRowItem,
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: mocks.useOrgUsersAsPopoverUsers,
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
    isReady: true,
  }),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: mocks.useFeatureFlagEnabled(key),
    isReady: true,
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

import { MY_TASKS_SORT_KEY } from "../my-tasks-view-state-keys";
import MyTasksPage from "../page";
import {
  CLERK_USER_ID,
  docsResult,
  setBaseDataMocks,
} from "./my-tasks-page-test-harness";

const DEFAULT_COLUMNS = ["type", "project", "assignee", "parent", "priority"];
const SORT_RECORD_KEY = `${MY_TASKS_SORT_KEY}${OWN_RECORD_KEY_SUFFIX}`;

describe("My Tasks Reset view", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.enabledFeatureFlags.clear();
    setBaseDataMocks(mocks);
    mocks.useCurrentUser.mockReturnValue({
      data: { id: CLERK_USER_ID },
      isLoading: false,
      refetch: mocks.refetchCurrentUser,
    });
    mocks.useDocumentsPage.mockReturnValue(
      docsResult({ data: [{ id: "doc-1" }] })
    );
  });

  afterEach(() => localStorage.clear());

  it("returns the view mode, grouping, shown columns and their order to the defaults", () => {
    render(<MyTasksPage />);
    act(() =>
      toolbar().tableViewMenuProps.onChangeGroupBy?.(GroupByMode.Status)
    );
    act(() => toolbar().tableViewMenuProps.onToggle?.("priority"));
    act(() =>
      listView().onReorderColumns(["parent", "type", "project", "assignee"])
    );
    expect(listView().groupBy).toBe(GroupByMode.Status);
    expect(listView().visibleColumns).toEqual([
      "parent",
      "type",
      "project",
      "assignee",
    ]);
    act(() => toolbar().tableViewMenuProps.onChangeView("card"));
    expect(toolbar().tableViewMenuProps.view).toBe("card");

    act(() => toolbar().tableViewMenuProps.onResetView());

    expect(toolbar().tableViewMenuProps.view).toBe("list");
    expect(listView().groupBy).toBe(GroupByMode.None);
    expect(listView().visibleColumns).toEqual(DEFAULT_COLUMNS);
  });

  it("keeps the tab, search, filters and sort", () => {
    const sort = JSON.stringify({
      sort: { column: "title", direction: "asc" },
    });
    localStorage.setItem(SORT_RECORD_KEY, sort);
    render(<MyTasksPage />);
    fireEvent.click(screen.getByRole("radio", { name: "Plans" }));
    act(() => toolbar().search.onFilterTextChange("auth"));

    act(() => toolbar().tableViewMenuProps.onResetView());

    expect(listView().filterCategory).toBe("plans");
    expect(listView().filterText).toBe("auth");
    expect(localStorage.getItem(SORT_RECORD_KEY)).toBe(sort);
    const filters = mocks.useProjectFilters.mock.results.at(-1)?.value;
    expect(filters.clearPersistedFilters).not.toHaveBeenCalled();
    expect(filters.clearAllFilters).not.toHaveBeenCalled();
  });
});

function toolbar(): CapturedToolbar {
  const captured = mocks.captured.toolbar;
  if (!captured) {
    throw new Error("the toolbar has not rendered");
  }
  return captured;
}

function listView(): CapturedListView {
  const captured = mocks.captured.listView;
  if (!captured) {
    throw new Error("the list has not rendered");
  }
  return captured;
}
