import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { screen, waitFor } from "@testing-library/react";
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
  useBranchesPageDataMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  headerMock: vi.fn(),
  navigationReplaceMock: vi.fn(),
  searchParamsMock: vi.fn(),
  useBranchesPageDataMock: vi.fn(),
}));
const { invalidateQueriesMock } = vi.hoisted(() => ({
  invalidateQueriesMock: vi.fn(),
}));
vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty: vi.fn() },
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

vi.mock("@repo/navigation/provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/navigation/provider")>()),
  useNavigationAdapterOptional: () => ({
    usePathValue: () => "/acme/branches",
    useSearchParamsSnapshot: () => searchParamsMock(),
  }),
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

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

const ADA = "Ada Lovelace";
const ROWS = [
  makeBranchRow({ branchName: "feature/a", id: "branch-a", owner: ADA }),
  makeBranchRow({ branchName: "feature/b", id: "branch-b", owner: ADA }),
];
const UNMATCHED_OWNER_QUERY = "owner=Nobody";

beforeEach(() => {
  headerMock.mockReset();
  headerMock.mockImplementation(renderHeaderMock);
  apiPostMock.mockReset();
  apiPostMock.mockResolvedValue({});
  searchParamsMock.mockReset();
  searchParamsMock.mockReturnValue(new URLSearchParams(UNMATCHED_OWNER_QUERY));
  navigationReplaceMock.mockReset();
  invalidateQueriesMock.mockReset();
  useBranchesPageDataMock.mockReset();
  useBranchesPageDataMock.mockImplementation((filters: BranchQueryFilters) =>
    pageDataResult({
      list: makeListResponse(filters.owners?.length ? [] : ROWS),
    })
  );
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe("BranchesPage zero-row semantics (ISS-9429)", () => {
  it("names a facet-narrowed page and withholds the date reset", async () => {
    render(<BranchesPage />);

    expect(await screen.findByText("No matching branches")).toBeInTheDocument();
    expect(
      screen.getByText(
        "No branches match the current filters. Try clearing a filter."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: MY_TASKS_RECENCY_SHOW_ALL_LABEL })
    ).toBeNull();
    expect(screen.queryByText("No branches yet")).toBeNull();
  });

  it("names a failed read rather than a filtered empty", async () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ isError: true, list: makeListResponse([]) })
    );

    render(<BranchesPage />);

    expect(
      await screen.findByText("Couldn't load branches")
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
    );
    expect(screen.queryByText("No matching branches")).toBeNull();
    expect(screen.queryByText("No branches yet")).toBeNull();
  });
});
