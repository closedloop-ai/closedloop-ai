import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
  makeBranchRow,
  makeListResponse,
  pageDataResult,
  renderBranchesPage as render,
  renderHeaderMock,
} from "./branches-page-fixtures";

const {
  apiPostMock,
  headerMock,
  navigationReplaceMock,
  searchParamsMock,
  savedViewsSnapshotMock,
  useBranchesPageDataMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  headerMock: vi.fn(),
  navigationReplaceMock: vi.fn(),
  searchParamsMock: vi.fn(),
  savedViewsSnapshotMock: vi.fn(),
  useBranchesPageDataMock: vi.fn(),
}));
const { invalidateQueriesMock } = vi.hoisted(() => ({
  invalidateQueriesMock: vi.fn(),
}));
vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty: vi.fn() },
}));

vi.mock("@repo/app/branches/hooks/use-branch-saved-views", () => ({
  useBranchSavedViewsStore: () => ({ isArrangementSettled: true }),
  useBranchSavedViews: (_store: unknown, snapshot: unknown) => {
    savedViewsSnapshotMock(snapshot);
    return {
      views: [],
      activeViewId: null,
      modified: false,
      isArrangementSettled: true,
      onSelectView: vi.fn(),
      onCreateView: vi.fn(),
      onUpdateView: vi.fn(),
      onRenameView: vi.fn(),
      onDeleteView: vi.fn(),
    };
  },
}));

vi.mock("@repo/app/branches/hooks/use-update-branch-priority", () => ({
  useUpdateBranchPriority: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/branches/hooks/use-branches", () => ({
  branchesKeys: {
    all: ["branches"],
    analyticsRoot: () => ["branches", "analytics"],
  },
  useBranchesPageData: useBranchesPageDataMock,
}));

vi.mock("@repo/app/branches/hooks/use-branches-server-groups", () => ({
  useBranchesServerGroups: () => ({
    isPending: false,
    serverGroups: undefined,
  }),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href, ...props }: { children: ReactNode; href: string }) =>
    React.createElement("a", { href, ...props }, children),
}));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: navigationReplaceMock,
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/acme/branches",
}));

vi.mock("@repo/app/shared/api/use-api-client", () => {
  const client = { post: apiPostMock };
  return { useApiClient: () => client };
});

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  githubKeys: { all: ["github"], backfill: () => ["github", "backfill"] },
  useGitHubIntegrationStatus: () => ({ data: undefined, isPending: false }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  const queryClient = { invalidateQueries: invalidateQueriesMock };
  return {
    ...actual,
    useQuery: () => ({ data: undefined, dataUpdatedAt: 0 }),
    useQueryClient: () => queryClient,
  };
});

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

const LINKED_PAGE_SIZE = 50;
const ROWS = [makeBranchRow({ branchName: "feature/a", id: "branch-a" })];

beforeEach(() => {
  headerMock.mockReset();
  headerMock.mockImplementation(renderHeaderMock);
  apiPostMock.mockReset();
  apiPostMock.mockResolvedValue({});
  searchParamsMock.mockReset();
  searchParamsMock.mockReturnValue(
    new URLSearchParams(`pageSize=${LINKED_PAGE_SIZE}`)
  );
  navigationReplaceMock.mockReset();
  invalidateQueriesMock.mockReset();
  savedViewsSnapshotMock.mockReset();
  useBranchesPageDataMock.mockReset();
  useBranchesPageDataMock.mockReturnValue(
    pageDataResult({ list: makeListResponse(ROWS) })
  );
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("BranchesPage saved-view capture (ISS-9447 M5)", () => {
  it("captures the reader's stored rows-per-page, not the size the link is paging by", async () => {
    render(<BranchesPage />);

    await waitFor(() => expect(savedViewsSnapshotMock).toHaveBeenCalled());
    const snapshot = savedViewsSnapshotMock.mock.calls.at(-1)?.[0] as
      | { columnWidths?: Record<string, number>; pageSize?: number }
      | undefined;

    expect(snapshot?.pageSize).toBe(DEFAULT_TABLE_PAGE_SIZE);
    expect(snapshot?.pageSize).not.toBe(LINKED_PAGE_SIZE);
    expect(snapshot?.columnWidths).toEqual({});
  });
});
