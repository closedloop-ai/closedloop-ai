import {
  type BranchAnalytics,
  BranchKpiState,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import {
  kpi,
  makeBranchAnalytics,
  makeBranchListMetrics,
} from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { branchesKeys } from "@repo/app/branches/hooks/use-branches";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import { QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderView, wireRow } from "./test-helpers";

const { openGitHubConnectMock, useDesktopAuthMock } = vi.hoisted(() => ({
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
}));

vi.mock("@repo/app/branches/components/branches-table", () => ({
  BranchesTable: () => null,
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
vi.mock(
  "@repo/app/branches/hooks/use-branch-view-state",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/branches/hooks/use-branch-view-state")
    >()),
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
  })
);

function analyticsWithActive(activeBranchCount: number): BranchAnalytics {
  return makeBranchAnalytics({
    activeBranchCount: kpi(BranchKpiState.Available, activeBranchCount),
    canonicalMetrics: makeBranchListMetrics({
      cohortSize: activeBranchCount,
      activeBranches: {
        current: {
          state: BranchMetricAvailability.Complete,
          value: activeBranchCount,
        },
      },
    }),
  });
}

function headlineValue(container: HTMLElement): string | null {
  const cards = container.querySelectorAll<HTMLElement>('[data-slot="card"]');
  for (const card of cards) {
    const label = card.querySelector('[data-slot="card-description"]');
    if (label?.textContent?.trim() === BRANCHES_HEADLINE_CARD_LABEL) {
      return (
        card.querySelector('[data-slot="card-title"]')?.textContent?.trim() ??
        null
      );
    }
  }
  return null;
}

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
      status: "authenticated",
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

function openRows(activeBranchCount: number) {
  return Array.from({ length: activeBranchCount }, (_, i) => ({
    ...wireRow,
    id: `owner%2Frepo::feature-${i}`,
    branchName: `feature/x-${i}`,
  }));
}

describe("Branches headline count stability mid-import (FEA-2938)", () => {
  it("does not regress across a nav-away+back while the import advances", async () => {
    let activeBranchCount = 1;
    const list = () => {
      const items = openRows(activeBranchCount);
      return Promise.resolve({
        items,
        total: items.length,
        viewerScope: BranchViewerScope.Self,
      });
    };
    const analytics = vi.fn(() =>
      Promise.resolve(analyticsWithActive(activeBranchCount))
    );
    const dataSource: BranchesDataSource = {
      scope: "local",
      list,
      detail: () => new Promise<never>(() => undefined),
      comments: () => new Promise<never>(() => undefined),
      trace: () => Promise.resolve(unavailableBranchTraceResult()),
      usage: () => new Promise<never>(() => undefined),
      analytics,
    };

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const first = renderView(dataSource, queryClient);
    await waitFor(() => expect(headlineValue(first.container)).toBe("1"));

    first.unmount();

    activeBranchCount = 9;
    await queryClient.invalidateQueries({ queryKey: branchesKeys.lists() });
    await queryClient.invalidateQueries({
      queryKey: branchesKeys.analyticsRoot(),
    });

    const second = renderView(dataSource, queryClient);
    expect(headlineValue(second.container)).toBe("1");
    await waitFor(() => expect(headlineValue(second.container)).toBe("9"));
  });
});
