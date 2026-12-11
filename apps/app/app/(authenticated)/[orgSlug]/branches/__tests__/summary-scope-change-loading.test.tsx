import { BRANCHES_SUMMARY_HONEST_LOADING_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
  headlineCardText,
  makeBranchRow,
  makeListResponse,
  pageDataResult,
  renderBranchesPage as render,
  renderHeaderMock,
} from "./branches-page-fixtures";

const FROZEN_NOW = new Date("2026-07-05T12:00:00.000Z");

const {
  apiPostMock,
  headerMock,
  navigationReplaceMock,
  searchParamsMock,
  useBranchesPageDataMock,
  featureFlagEnabledMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  headerMock: vi.fn(),
  navigationReplaceMock: vi.fn(),
  searchParamsMock: vi.fn(),
  useBranchesPageDataMock: vi.fn(),
  featureFlagEnabledMock: vi.fn<(flag: string) => boolean>(() => false),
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

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => {
  const snapshot = {
    getToken: () => Promise.resolve(null),
    isLoaded: true,
    orgId: "org_test",
    userId: "user_test",
  };
  return {
    useAuthSnapshot: () => snapshot,
    useOptionalAuthSnapshot: () => snapshot,
  };
});

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGateOptional: (flag: string) => ({
    enabled: featureFlagEnabledMock(flag),
    isReady: true,
  }),
  useFeatureFlagEnabled: (flag: string) => featureFlagEnabledMock(flag),
  useFeatureFlagEnabledOptional: (flag: string) => featureFlagEnabledMock(flag),
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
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
  const queryClient = { invalidateQueries: vi.fn() };
  return {
    ...actual,
    useQuery: () => ({ data: undefined, dataUpdatedAt: 0 }),
    useQueryClient: () => queryClient,
  };
});

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

describe("branches summary scope-change loading (ISS-9887)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FROZEN_NOW);
    localStorage.clear();
    featureFlagEnabledMock.mockImplementation(() => false);
    headerMock.mockImplementation(renderHeaderMock);
    searchParamsMock.mockReturnValue(new URLSearchParams());
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    vi.clearAllMocks();
  });

  function enableHonestLoading() {
    featureFlagEnabledMock.mockImplementation(
      (flag) => flag === BRANCHES_SUMMARY_HONEST_LOADING_FLAG_KEY
    );
  }

  function renderHoldingPreviousScope(isPlaceholderData: boolean) {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        isPlaceholderData,
        list: makeListResponse([makeBranchRow()]),
      })
    );
    return render(<BranchesPage />);
  }

  it("does not state the previous window's figures while the new one loads", () => {
    enableHonestLoading();

    const { container } = renderHoldingPreviousScope(true);

    expect(headlineCardText()).not.toContain("1");
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  });

  it("states them again once the read is serving this window", () => {
    enableHonestLoading();

    const { container } = renderHoldingPreviousScope(false);

    expect(headlineCardText()).toContain("1");
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });
});
