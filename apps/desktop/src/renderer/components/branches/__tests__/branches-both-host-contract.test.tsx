import type { BranchUsageSummary } from "@repo/api/src/types/branch";
import { BranchViewerScope } from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import {
  BRANCHES_BOTH_HOST_CONTRACT,
  type BranchesBothHostFixture,
} from "@repo/app/branches/__tests__/branches-both-host-contract";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BranchSortKey } from "@repo/app/branches/lib/branch-sort-group";
import {
  DESKTOP_HOST,
  runBothHostContract,
} from "@repo/app/shared/testing/both-host-render-contract";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderView } from "./test-helpers";

const {
  beginSignInMock,
  getGitHubIntegrationStatusMock,
  openGitHubConnectMock,
  useDesktopAuthMock,
} = vi.hoisted(() => ({
  beginSignInMock: vi.fn(),
  getGitHubIntegrationStatusMock: vi.fn(),
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
}));
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

vi.mock("@repo/app/branches/components/branches-summary-cards", () => ({
  BranchesSummaryCards: () => null,
}));
vi.mock("@repo/app/branches/hooks/use-branch-saved-views", () => ({
  useBranchSavedViewsStore: () => ({ isArrangementSettled: true }),
  useBranchSavedViews: () => ({
    activeViewId: null,
    isArrangementSettled: true,
    modified: false,
    onCreateView: vi.fn(),
    onDeleteView: vi.fn(),
    onRenameView: vi.fn(),
    onSelectView: vi.fn(),
    onUpdateView: vi.fn(),
    views: [],
  }),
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
  const visibleColumns = new Set(
    actual.APPROVED_BRANCH_TOGGLEABLE_COLUMNS.map((column) => column.id)
  );
  return {
    ...actual,
    useBranchViewState: () => ({
      applyArrangement: vi.fn(),
      columnOrder: [],
      dateRange: "all",
      hiddenSummaryCards: new Set<string>(),
      isViewReady: true,
      resetColumns: vi.fn(),
      resetView: vi.fn(),
      setColumnOrder: vi.fn(),
      setDateRange: vi.fn(),
      setSort: vi.fn(),
      sortDir: "desc",
      sortKey: BranchSortKey.LastActivity,
      toggleColumn: vi.fn(),
      toggleSortDir: vi.fn(),
      toggleSummaryCard: vi.fn(),
      visibleColumns,
    }),
  };
});

let contractRows = BRANCHES_BOTH_HOST_CONTRACT.cases[0].fixture.rows;

const dataSource: BranchesDataSource = {
  analytics: () => Promise.resolve(makeBranchAnalytics()),
  comments: () => new Promise<never>(() => undefined),
  detail: () => new Promise<never>(() => undefined),
  list: () =>
    Promise.resolve({
      items: [...contractRows],
      total: contractRows.length,
      viewerScope: BranchViewerScope.Self,
    }),
  scope: "local",
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<BranchUsageSummary>(() => undefined),
};

beforeEach(() => {
  vi.clearAllMocks();
  beginSignInMock.mockResolvedValue({ ok: true });
  getGitHubIntegrationStatusMock.mockResolvedValue({ connected: true });
  openGitHubConnectMock.mockResolvedValue({ ok: true, url: "" });
  useDesktopAuthMock.mockReturnValue({
    beginSignIn: beginSignInMock,
    state: {
      organizationId: "org-1",
      status: "authenticated",
      userId: "user-1",
    },
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getGitHubIntegrationStatus: getGitHubIntegrationStatusMock,
      openGitHubConnect: openGitHubConnectMock,
    },
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

runBothHostContract<BranchesBothHostFixture>({
  contract: BRANCHES_BOTH_HOST_CONTRACT,
  host: DESKTOP_HOST,
  mount: (fixture) => {
    contractRows = fixture.rows;
    renderView(
      dataSource,
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
        },
      }),
      []
    );
  },
});

it("keeps shared adoption active while GitHub status is unresolved", async () => {
  getGitHubIntegrationStatusMock.mockReturnValue(new Promise(() => undefined));
  contractRows = BRANCHES_BOTH_HOST_CONTRACT.cases[0].fixture.rows;

  const result = renderView(
    dataSource,
    new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
      },
    }),
    []
  );

  expect(await result.findByText(contractRows[0]!.branchName)).not.toBeNull();
  expect(
    result.container.querySelector('[data-grid-row-id="__grid-chrome__header"]')
  ).not.toBeNull();
  fireEvent.contextMenu(await result.findByText(contractRows[0]!.branchName));
  expect(
    await result.findByRole("menuitem", { name: "Copy branch name" })
  ).not.toBeNull();
});
