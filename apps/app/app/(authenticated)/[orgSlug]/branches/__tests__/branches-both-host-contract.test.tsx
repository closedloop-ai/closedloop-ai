import {
  BRANCHES_BOTH_HOST_CONTRACT,
  type BranchesBothHostFixture,
  CONTRACT_ORG_SLUG,
} from "@repo/app/branches/__tests__/branches-both-host-contract";
import {
  runBothHostContract,
  WEB_HOST,
} from "@repo/app/shared/testing/both-host-render-contract";
import { fireEvent } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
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
  useGitHubIntegrationStatusMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  headerMock: vi.fn(),
  navigationReplaceMock: vi.fn(),
  searchParamsMock: vi.fn(),
  useBranchesPageDataMock: vi.fn(),
  useGitHubIntegrationStatusMock: vi.fn(),
}));
const { enabledFlags } = vi.hoisted(() => ({
  enabledFlags: new Set<string>(),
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
  usePath: () => `/${CONTRACT_ORG_SLUG}/branches`,
}));

vi.mock("@repo/app/shared/api/use-api-client", () => {
  const client = { post: apiPostMock };
  return { useApiClient: () => client };
});

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  githubKeys: { all: ["github"], backfill: () => ["github", "backfill"] },
  useGitHubIntegrationStatus: useGitHubIntegrationStatusMock,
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
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: enabledFlags.has(key),
    isReady: true,
    isResolved: true,
  }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => CONTRACT_ORG_SLUG,
}));

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

beforeEach(() => {
  headerMock.mockReset();
  headerMock.mockImplementation(renderHeaderMock);
  apiPostMock.mockReset();
  apiPostMock.mockResolvedValue({});
  searchParamsMock.mockReset();
  searchParamsMock.mockReturnValue(new URLSearchParams());
  navigationReplaceMock.mockReset();
  invalidateQueriesMock.mockReset();
  useBranchesPageDataMock.mockReset();
  useGitHubIntegrationStatusMock.mockReset();
  useGitHubIntegrationStatusMock.mockReturnValue({
    data: { connected: true },
    isPending: false,
  });
  enabledFlags.clear();
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

runBothHostContract<BranchesBothHostFixture>({
  contract: BRANCHES_BOTH_HOST_CONTRACT,
  host: WEB_HOST,
  mount: (fixture) => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({ list: makeListResponse([...fixture.rows]) })
    );
    render(<BranchesPage />);
  },
});

it("keeps shared adoption active while GitHub status is unresolved", async () => {
  const fixture = BRANCHES_BOTH_HOST_CONTRACT.cases[0].fixture;
  useGitHubIntegrationStatusMock.mockReturnValue({
    data: undefined,
    isPending: true,
  });
  useBranchesPageDataMock.mockReturnValue(
    pageDataResult({ list: makeListResponse([...fixture.rows]) })
  );

  const result = render(<BranchesPage />);

  expect(await result.findByText(fixture.rows[0]!.branchName)).toBeVisible();
  expect(
    result.container.querySelector('[data-grid-row-id="__grid-chrome__header"]')
  ).not.toBeNull();
  fireEvent.contextMenu(await result.findByText(fixture.rows[0]!.branchName));
  expect(
    await result.findByRole("menuitem", { name: "Copy branch name" })
  ).toBeVisible();
});
