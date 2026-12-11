import { GitHubBackfillMode } from "@repo/api/src/types/github";
import { screen, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetPostConnectBackfillClaims } from "@/lib/github-post-connect-backfill";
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
  orgSlugMock,
  searchParamsMock,
  useBranchesPageDataMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  headerMock: vi.fn(),
  navigationReplaceMock: vi.fn(),
  orgSlugMock: vi.fn(),
  searchParamsMock: vi.fn(),
  useBranchesPageDataMock: vi.fn(),
}));
const { invalidateQueriesMock } = vi.hoisted(() => ({
  invalidateQueriesMock: vi.fn(),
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
    useQueryClient: () => queryClient,
    useQuery: () => ({ data: undefined, dataUpdatedAt: 0 }),
  };
});

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: orgSlugMock,
}));

function backfillCalls() {
  return apiPostMock.mock.calls.filter(
    ([path]) => path === "/integrations/github/backfill"
  );
}

function githubInvalidations() {
  return invalidateQueriesMock.mock.calls.filter(
    ([arg]) => arg?.queryKey?.[0] === "github"
  );
}

beforeEach(() => {
  resetPostConnectBackfillClaims();
  headerMock.mockReset();
  apiPostMock.mockReset();
  orgSlugMock.mockReset();
  orgSlugMock.mockReturnValue("acme");
  searchParamsMock.mockReset();
  useBranchesPageDataMock.mockReset();
  navigationReplaceMock.mockReset();
  invalidateQueriesMock.mockReset();
  headerMock.mockImplementation(renderHeaderMock);
  useBranchesPageDataMock.mockReturnValue(
    pageDataResult({ list: makeListResponse([makeBranchRow()]) })
  );
  apiPostMock.mockResolvedValue({});
  searchParamsMock.mockReturnValue(new URLSearchParams("github=connected"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("BranchesPage GitHub connect return", () => {
  it("starts backfill and invalidates branches after a connected return", async () => {
    render(<BranchesPage />);

    expect(
      screen.getByText("GitHub is connected. Branch data is refreshing.")
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiPostMock).toHaveBeenCalledWith(
        "/integrations/github/backfill",
        { mode: GitHubBackfillMode.Apply }
      )
    );
    expect(invalidateQueriesMock).toHaveBeenCalledWith({
      queryKey: ["github"],
    });
    expect(invalidateQueriesMock).toHaveBeenCalledWith({
      queryKey: ["branches"],
    });
  });

  it("does not re-fire the backfill when the page remounts", async () => {
    const { unmount } = render(<BranchesPage />);
    await waitFor(() => expect(backfillCalls()).toHaveLength(1));
    unmount();
    invalidateQueriesMock.mockClear();

    render(<BranchesPage />);

    await waitFor(() => expect(githubInvalidations()).toHaveLength(1));
    expect(backfillCalls()).toHaveLength(1);
  });

  it("claims per org: a second org fires, and a return to the first does not", async () => {
    const acme = render(<BranchesPage />);
    await waitFor(() => expect(backfillCalls()).toHaveLength(1));
    acme.unmount();
    invalidateQueriesMock.mockClear();

    orgSlugMock.mockReturnValue("globex");
    const globex = render(<BranchesPage />);
    await waitFor(() => expect(githubInvalidations()).toHaveLength(1));
    await waitFor(() => expect(backfillCalls()).toHaveLength(2));
    globex.unmount();
    invalidateQueriesMock.mockClear();

    orgSlugMock.mockReturnValue("acme");
    render(<BranchesPage />);

    await waitFor(() => expect(githubInvalidations()).toHaveLength(1));
    expect(backfillCalls()).toHaveLength(2);
  });

  it("invalidates branches even when the backfill is abandoned at the deadline", async () => {
    apiPostMock.mockRejectedValue(new Error("timed out"));

    render(<BranchesPage />);

    await waitFor(() =>
      expect(
        invalidateQueriesMock.mock.calls.filter(
          ([arg]) => arg?.queryKey?.[0] === "branches"
        )
      ).toHaveLength(2)
    );
    expect(
      screen.queryByText(
        "Branch refresh failed. Retry from the Refresh button."
      )
    ).not.toBeInTheDocument();
  });
});
