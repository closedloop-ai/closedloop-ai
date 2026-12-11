import { GitHubBackfillMode } from "@repo/api/src/types/github";
import { BranchRefreshState } from "@repo/app/branches/components/branch-refresh-status";
import type { BranchShellViewProps } from "@repo/app/branches/components/branch-shell-view-props";
import { BranchDetailErrorKind } from "@repo/app/branches/lib/branch-detail-error";
import { ApiError } from "@repo/app/shared/api/api-error";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetPostConnectBackfillClaims } from "@/lib/github-post-connect-backfill";
import BranchDetailRoutePage from "../page";

const {
  apiPostMock,
  branchDetailPageMock,
  headerMock,
  orgSlugMock,
  routeParamsMock,
  searchParamsMock,
  useBranchDetailMock,
  featureFlagEnabledMock,
} = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  branchDetailPageMock: vi.fn(),
  headerMock: vi.fn(),
  orgSlugMock: vi.fn(),
  routeParamsMock: vi.fn(),
  searchParamsMock: vi.fn(),
  useBranchDetailMock: vi.fn(),
  featureFlagEnabledMock: vi.fn(),
}));

const { invalidateQueriesMock, shellTab } = vi.hoisted(() => ({
  invalidateQueriesMock: vi.fn(),
  shellTab: { value: "artifact" },
}));
const REFRESH_BUTTON_NAME_PATTERN = /refresh/i;
const COMMENTS_TOGGLE = /^(Show|Hide) comments rail$/;
vi.mock("@/hooks/use-github-authorize-href", () => ({
  useGitHubAuthorizeHref: () =>
    "https://github.com/apps/closedloop/installations/new",
}));

vi.mock("@repo/app/branches/hooks/use-branches", () => ({
  branchesKeys: {
    all: ["branches"],
    analyticsRoot: () => ["branches", "analytics"],
    commentsRoot: () => ["branches", "comments"],
    details: () => ["branches", "detail"],
    traces: () => ["branches", "trace"],
  },
  useBranchDetail: useBranchDetailMock,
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

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

vi.mock("@repo/app/shared/api/use-api-client", () => {
  const client = { post: apiPostMock };
  return { useApiClient: () => client };
});

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  githubKeys: { all: ["github"], backfill: () => ["github", "backfill"] },
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (flag: string) => featureFlagEnabledMock(flag),
  useFeatureFlagEnabledOptional: (flag: string) => featureFlagEnabledMock(flag),
}));

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: routeParamsMock,
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: headerMock,
}));

vi.mock("@repo/app/branches/components/branch-shell-view", () => ({
  BranchShellView: branchDetailPageMock,
}));
vi.mock(
  "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route",
  () => ({
    useArtifactDetailTabRoute: () => ({ activeTab: shellTab.value }),
  })
);

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: orgSlugMock,
}));

describe("BranchDetailRoutePage", () => {
  beforeEach(() => {
    resetPostConnectBackfillClaims();
    branchDetailPageMock.mockReset();
    apiPostMock.mockReset();
    orgSlugMock.mockReset();
    orgSlugMock.mockReturnValue("acme");
    headerMock.mockReset();
    routeParamsMock.mockReset();
    searchParamsMock.mockReset();
    useBranchDetailMock.mockReset();
    featureFlagEnabledMock.mockReset();
    globalThis.localStorage.clear();
    shellTab.value = ArtifactDetailTab.Artifact;
    routeParamsMock.mockReturnValue({ branchId: "branch-1" });
    headerMock.mockImplementation(({ children }: { children: ReactNode }) =>
      React.createElement("div", { "data-testid": "header" }, children)
    );
    branchDetailPageMock.mockReturnValue(
      React.createElement("div", { "data-testid": "branch-detail" })
    );
    useBranchDetailMock.mockReturnValue({
      data: { branchName: "feature/web-branches" },
      error: null,
      isError: false,
      isFetching: false,
      isLoading: false,
    });
    apiPostMock.mockResolvedValue({});
    searchParamsMock.mockReturnValue(new URLSearchParams());
  });

  it("forwards the comment the URL addresses", () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("comment=thread-7"));

    render(<BranchDetailRoutePage />);

    expect(lastBranchDetailProps()).toEqual(
      expect.objectContaining({ selectedThreadId: "thread-7" })
    );
  });

  it("forwards no addressed comment when the URL names none", () => {
    render(<BranchDetailRoutePage />);

    expect(lastBranchDetailProps()).toEqual(
      expect.objectContaining({ selectedThreadId: null })
    );
  });

  it("names the browser tab after the branch, behind the flag", () => {
    const previousTitle = document.title;
    document.title = "Closedloop.ai";
    try {
      const flaggedOff = render(<BranchDetailRoutePage />);
      expect(document.title).toBe("Closedloop.ai");
      flaggedOff.unmount();

      featureFlagEnabledMock.mockImplementation(
        (flag: string) => flag === SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
      );
      const named = render(<BranchDetailRoutePage />);
      expect(document.title).toBe("feature/web-branches | Closedloop.ai");
      named.unmount();

      useBranchDetailMock.mockReturnValue({
        data: undefined,
        error: null,
        isError: false,
        isFetching: false,
        isLoading: true,
      });
      render(<BranchDetailRoutePage />);
      expect(document.title).toBe("Branch | Closedloop.ai");
    } finally {
      document.title = previousTitle;
    }
  });

  it("renders the shared detail body directly with no feature-flag gate (FEA-4155)", () => {
    render(<BranchDetailRoutePage />);

    expect(
      screen.getByTestId("branch-detail").closest("[data-feature-flag]")
    ).toBeNull();
    expect(useBranchDetailMock).toHaveBeenCalledWith("branch-1", undefined, {
      cacheScope: "org:acme",
    });
    expect(headerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        breadcrumbs: [
          { label: "Branches", href: "/acme/branches" },
          { label: "feature/web-branches" },
        ],
        suppressPageHeading: true,
      }),
      undefined
    );
    expect(branchDetailPageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        backHref: "/acme/branches",
        branchId: "branch-1",
        errorKind: BranchDetailErrorKind.ProviderError,
        isError: false,
        isLoading: false,
        queryIdentity: { cacheScope: "org:acme" },
        refreshState: BranchRefreshState.Idle,
      }),
      undefined
    );
  });

  it("points Back at the sessions list when arriving via a session cross-link (?from=session, FEA-4262)", () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("from=session"));

    render(<BranchDetailRoutePage />);

    expect(branchDetailPageMock).toHaveBeenCalledWith(
      expect.objectContaining({ backHref: "/acme/sessions" }),
      undefined
    );
  });

  it("falls back to the static Branches list when no referrer is present (FEA-4262)", () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("from=bogus"));

    render(<BranchDetailRoutePage />);

    expect(branchDetailPageMock).toHaveBeenCalledWith(
      expect.objectContaining({ backHref: "/acme/branches" }),
      undefined
    );
  });

  it("leaves canonical and legacy tab parsing to the mounted shared shell", () => {
    searchParamsMock.mockReturnValue(
      new URLSearchParams("tab=sessions-timeline")
    );
    render(<BranchDetailRoutePage />);
    expect(lastBranchDetailProps()).not.toHaveProperty("initialTab");
  });

  it("forwards an authoritative detail refresh for Files changed recovery", async () => {
    const refetch = vi.fn().mockResolvedValue({ isError: false });
    useBranchDetailMock.mockReturnValue({
      data: undefined,
      isError: false,
      isLoading: false,
      refetch,
    });
    render(<BranchDetailRoutePage />);
    await lastBranchDetailProps().onRefreshDetails?.();
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("coerces an invalid route id to the disabled hook id", () => {
    routeParamsMock.mockReturnValue({ branchId: ["bad"] });

    render(<BranchDetailRoutePage />);

    expect(useBranchDetailMock).toHaveBeenCalledWith("", undefined, {
      cacheScope: "org:acme",
    });
    expect(branchDetailPageMock).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: "" }),
      undefined
    );
  });

  it("classifies a 404 detail failure as not-present", () => {
    useBranchDetailMock.mockReturnValue({
      data: undefined,
      error: new ApiError("Missing branch", 404),
      isError: true,
      isFetching: false,
      isLoading: false,
    });

    render(<BranchDetailRoutePage />);

    expect(branchDetailPageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        errorKind: BranchDetailErrorKind.NotPresent,
        isError: true,
      }),
      undefined
    );
  });

  it.each([
    [ArtifactDetailTab.Artifact, 1],
    [ArtifactDetailTab.Sessions, 1],
    [ArtifactDetailTab.Details, 0],
  ])(
    "shows the header's comments button on the %s tab %i time(s) (ISS-12300 D3)",
    (tab, count) => {
      shellTab.value = tab;
      render(<BranchDetailRoutePage />);

      expect(
        screen.queryAllByRole("button", { name: COMMENTS_TOGGLE })
      ).toHaveLength(count);
    }
  );

  it("does not render the removed manual Refresh action", () => {
    render(<BranchDetailRoutePage />);

    expect(
      screen.queryByRole("button", { name: REFRESH_BUTTON_NAME_PATTERN })
    ).toBeNull();
  });

  it("forwards an org-scoped getArtifactHref that resolves recognized slugs to their canonical route (FEA-4292)", () => {
    render(<BranchDetailRoutePage />);

    const props = lastBranchDetailProps() as {
      getArtifactHref?: (slug: string) => string | null;
    };
    expect(props.getArtifactHref).toBeInstanceOf(Function);
    expect(props.getArtifactHref?.("FEA-3595")).toBe(
      "/acme/documents/FEA-3595"
    );
    expect(props.getArtifactHref?.("fea-1952")).toBe(
      "/acme/documents/FEA-1952"
    );
    expect(props.getArtifactHref?.("PLN-988")).toBe("/acme/documents/PLN-988");
    expect(props.getArtifactHref?.("WRK-12")).toBeNull();
    expect(props.getArtifactHref?.("not-a-slug")).toBeNull();
  });

  it("starts backfill and invalidates detail after a connected return", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("github=connected"));

    render(<BranchDetailRoutePage />);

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
    searchParamsMock.mockReturnValue(new URLSearchParams("github=connected"));
    const backfillCalls = () =>
      apiPostMock.mock.calls.filter(
        ([path]) => path === "/integrations/github/backfill"
      );

    const { unmount } = render(<BranchDetailRoutePage />);
    await waitFor(() => expect(backfillCalls()).toHaveLength(1));
    unmount();
    invalidateQueriesMock.mockClear();

    render(<BranchDetailRoutePage />);

    await waitFor(() =>
      expect(
        invalidateQueriesMock.mock.calls.filter(
          ([arg]) => arg?.queryKey?.[0] === "github"
        )
      ).toHaveLength(1)
    );
    expect(backfillCalls()).toHaveLength(1);
  });

  it("claims per org: a second org fires, and a return to the first does not", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("github=connected"));
    const backfillCalls = () =>
      apiPostMock.mock.calls.filter(
        ([path]) => path === "/integrations/github/backfill"
      );
    const githubInvalidations = () =>
      invalidateQueriesMock.mock.calls.filter(
        ([arg]) => arg?.queryKey?.[0] === "github"
      );

    const acme = render(<BranchDetailRoutePage />);
    await waitFor(() => expect(backfillCalls()).toHaveLength(1));
    acme.unmount();
    invalidateQueriesMock.mockClear();

    orgSlugMock.mockReturnValue("globex");
    const globex = render(<BranchDetailRoutePage />);
    await waitFor(() => expect(githubInvalidations()).toHaveLength(1));
    await waitFor(() => expect(backfillCalls()).toHaveLength(2));
    globex.unmount();
    invalidateQueriesMock.mockClear();

    orgSlugMock.mockReturnValue("acme");
    render(<BranchDetailRoutePage />);

    await waitFor(() => expect(githubInvalidations()).toHaveLength(1));
    expect(backfillCalls()).toHaveLength(2);
  });

  it("invalidates branches even when the backfill is abandoned at the deadline", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("github=connected"));
    apiPostMock.mockRejectedValue(new Error("timed out"));
    invalidateQueriesMock.mockClear();

    render(<BranchDetailRoutePage />);

    await waitFor(() =>
      expect(
        invalidateQueriesMock.mock.calls.filter(
          ([arg]) => arg?.queryKey?.[0] === "branches"
        )
      ).toHaveLength(2)
    );
  });

  it("does not inject the retired Branch Related Sessions slot (ISS-10799)", () => {
    useBranchDetailMock.mockReturnValue({
      data: {
        branchName: "feature/web-branches",
        artifactId: "branch-artifact-1",
      },
      isError: false,
      isLoading: false,
    });
    render(<BranchDetailRoutePage />);
    expect(lastBranchDetailProps()).not.toHaveProperty("relatedSessionsSlot");
  });
});

function lastBranchDetailProps(): BranchShellViewProps {
  const call = branchDetailPageMock.mock.calls.at(-1);
  if (!call) {
    throw new Error("BranchShellView was never rendered");
  }
  return call[0];
}
