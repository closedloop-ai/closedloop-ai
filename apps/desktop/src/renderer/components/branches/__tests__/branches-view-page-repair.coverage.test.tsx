import {
  type BranchesPageData,
  type BranchUsageSummary,
  BranchViewerScope,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListFacetAvailability,
} from "@repo/api/src/types/branch-list-contract";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { SurfaceAnalyticsProvider } from "@repo/app/shared/observability/surface-analytics-context";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { BranchesView } from "../branches-view";
import { inertApiAdapter, wireRow } from "./test-helpers";

const PAGE_PARAM_PATTERN = /[?&]page=/;

const { openGitHubConnectMock, useDesktopAuthMock } = vi.hoisted(() => ({
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
}));

vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));
vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: () => ({ dateRange: "all", setDateRange: vi.fn() }),
}));
vi.mock("@repo/app/branches/hooks/use-branch-view-state", async (original) => {
  const actual =
    await original<
      typeof import("@repo/app/branches/hooks/use-branch-view-state")
    >();
  return {
    ...actual,
    useBranchViewState: () => ({
      isViewReady: true,
      sortKey: "updated",
      sortDir: "desc",
      dateRange: "all",
      visibleColumns: new Set<string>(["repo"]),
      setSort: vi.fn(),
      toggleSortDir: vi.fn(),
      setDateRange: vi.fn(),
      toggleColumn: vi.fn(),
    }),
  };
});

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  openGitHubConnectMock.mockResolvedValue({
    ok: true,
    url: "http://localhost",
  });
  useDesktopAuthMock.mockReturnValue({
    state: {
      status: DesktopAuthStatus.Authenticated,
      userId: "user-1",
      organizationId: "org-1",
    },
    beginSignIn: vi.fn(),
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { openGitHubConnect: openGitHubConnectMock },
  });
});

function row(id: string, activityIsoMinuteOffset: number): WireBranchRow {
  return {
    ...wireRow,
    id: `owner%2Frepo::${id}`,
    branchName: id,
    lastActivityAt: new Date(
      Date.UTC(2026, 5, 17, 12, activityIsoMinuteOffset)
    ).toISOString(),
    sessionIds: [`session-${id}`],
  };
}

function serverPageResponse(
  offset: number,
  branchNames: string[]
): BranchesPageData["list"] {
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    items: branchNames.map((name, index) =>
      Object.assign(row(name, index), { id: `owner%2Frepo::${name}` })
    ),
    total: branchNames.length,
    viewerScope: BranchViewerScope.Self,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset,
      requestedOffset: offset,
      now: "2026-06-17T12:00:00.000Z",
    },
    facets: {
      names: emptyFacet,
      owners: emptyFacet,
      collaborators: emptyFacet,
      statuses: emptyFacet,
      pullRequests: emptyFacet,
      lastActiveRanges: emptyFacet,
      repositories: emptyFacet,
      tags: emptyFacet,
    },
  };
}

function renderWithNavigation(
  dataSource: BranchesDataSource,
  initialPath: string
) {
  const navigation = createMemoryNavigation({ initialPath });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
        <ApiAdapterProvider adapter={inertApiAdapter}>
          <FeatureFlagAdapterProvider
            adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
          >
            <NavigationProvider adapter={navigation.adapter}>
              <SurfaceAnalyticsProvider
                capture={() => undefined}
                surface={Surface.Desktop}
              >
                <BranchesView dataSource={dataSource} isActive={true} />
              </SurfaceAnalyticsProvider>
            </NavigationProvider>
          </FeatureFlagAdapterProvider>
        </ApiAdapterProvider>
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
  return navigation;
}

describe("BranchesView server-page offset repair", () => {
  it("corrects the URL's requested page down to what the server actually served", async () => {
    const dataSource: BranchesDataSource = {
      scope: "local",
      list: () => Promise.resolve(serverPageResponse(0, ["server-row"])),
      detail: () => new Promise<never>(() => undefined),
      comments: () => new Promise<never>(() => undefined),
      trace: () => Promise.resolve(unavailableBranchTraceResult()),
      usage: () => new Promise<BranchUsageSummary>(() => undefined),
      analytics: () => Promise.resolve(makeBranchAnalytics()),
    };

    const navigation = renderWithNavigation(dataSource, "/branches?page=6");

    expect(await screen.findByText("server-row")).toBeTruthy();
    await waitFor(() =>
      expect(navigation.getCurrentHref()).not.toContain("page=6")
    );
    expect(navigation.getCurrentHref()).not.toMatch(PAGE_PARAM_PATTERN);
  });

  it("leaves a deep-linked page alone while the served page is empty", async () => {
    const list = vi.fn<BranchesDataSource["list"]>(() =>
      Promise.resolve(serverPageResponse(0, []))
    );
    const dataSource: BranchesDataSource = {
      scope: "local",
      list,
      detail: () => new Promise<never>(() => undefined),
      comments: () => new Promise<never>(() => undefined),
      trace: () => Promise.resolve(unavailableBranchTraceResult()),
      usage: () => new Promise<BranchUsageSummary>(() => undefined),
      analytics: () => Promise.resolve(makeBranchAnalytics()),
    };

    const navigation = renderWithNavigation(dataSource, "/branches?page=6");

    expect(await screen.findByText("No branches yet")).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
    expect(navigation.getCurrentHref()).toContain("page=6");
  });

  it("leaves the URL's page alone when it already matches what the server served", async () => {
    const dataSource: BranchesDataSource = {
      scope: "local",
      list: () => Promise.resolve(serverPageResponse(0, ["server-row"])),
      detail: () => new Promise<never>(() => undefined),
      comments: () => new Promise<never>(() => undefined),
      trace: () => Promise.resolve(unavailableBranchTraceResult()),
      usage: () => new Promise<BranchUsageSummary>(() => undefined),
      analytics: () => Promise.resolve(makeBranchAnalytics()),
    };

    const navigation = renderWithNavigation(dataSource, "/branches");

    expect(await screen.findByText("server-row")).toBeTruthy();
    expect(navigation.getCurrentHref()).not.toMatch(PAGE_PARAM_PATTERN);
  });
});
