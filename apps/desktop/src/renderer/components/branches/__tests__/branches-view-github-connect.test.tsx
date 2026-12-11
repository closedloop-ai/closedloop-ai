import {
  type BranchUsageSummary,
  BranchViewerScope,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import { ConnectGitHubIndicator } from "@repo/app/branches/components/connect-github-indicator";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { GatedMetricIndicatorVariant } from "@repo/app/shared/components/gated-metric-indicator";
import { render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { renderView, wireRow } from "./test-helpers";

const {
  beginSignInMock,
  openGitHubConnectMock,
  useDesktopAuthMock,
  summaryCardsPropsMock,
  applyArrangementMock,
  setSharedDateRangeMock,
  savedViewsApplyMock,
  savedViewsPropMock,
  useSharedDateRangeMock,
} = vi.hoisted(() => ({
  beginSignInMock: vi.fn(),
  openGitHubConnectMock: vi.fn(),
  useDesktopAuthMock: vi.fn(),
  summaryCardsPropsMock: vi.fn(),
  applyArrangementMock: vi.fn(),
  setSharedDateRangeMock: vi.fn(),
  savedViewsApplyMock: vi.fn(),
  savedViewsPropMock: vi.fn(),
  useSharedDateRangeMock: vi.fn(),
}));

vi.mock("@repo/app/branches/components/branches-summary-cards", () => ({
  BranchesSummaryCards: (props: { approved?: boolean }) => {
    summaryCardsPropsMock(props);
    return null;
  },
}));

vi.mock(
  "@repo/app/branches/components/branches-list-toolbar-v2",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/branches/components/branches-list-toolbar-v2")
    >()),
    BranchesListToolbarV2: (props: { savedViews?: unknown }) => {
      savedViewsPropMock(props.savedViews);
      return null;
    },
  })
);

vi.mock("@repo/app/branches/hooks/use-branch-saved-views", () => ({
  useBranchSavedViewsStore: () => ({ isArrangementSettled: true }),
  useBranchSavedViews: (
    _store: unknown,
    _snapshot: unknown,
    apply: {
      applyArrangement: (a: {
        sortKey: string;
        sortDir: string;
        dateRange: string;
        hiddenColumns: string[];
        columnOrder: string[];
      }) => void;
      applyFilters: (f: unknown) => void;
    }
  ) => {
    savedViewsApplyMock(apply);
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
vi.mock("@repo/app/branches/data-source/branches-live-bridge", () => ({
  BranchesLiveBridge: () => null,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: useSharedDateRangeMock,
}));

vi.mock(
  "@repo/app/branches/hooks/use-branch-view-state",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/branches/hooks/use-branch-view-state")
    >()),
    useBranchViewState: (_persistKey: string, approved = false) => ({
      isViewReady: true,
      sortKey: "updated",
      sortDir: "desc",
      dateRange: "all",
      visibleColumns: new Set(
        approved
          ? [
              "owner",
              "collaborators",
              "sessions",
              "changes",
              "status",
              "pr",
              "lastActivity",
              "repo",
              "tags",
            ]
          : [
              "repo",
              "owner",
              "status",
              "updated",
              "sessions",
              "changes",
              "behindAhead",
              "pr",
              "checks",
            ]
      ),
      columnOrder: approved
        ? ["status", "owner", "sessions"]
        : ["repo", "owner", "status", "lastActivity", "sessions", "changes"],
      setColumnOrder: vi.fn(),
      setSort: vi.fn(),
      toggleSortDir: vi.fn(),
      setDateRange: vi.fn(),
      toggleColumn: vi.fn(),
      resetColumns: vi.fn(),
      resetView: vi.fn(),
      applyArrangement: applyArrangementMock,
    }),
  })
);

const CONNECT_GITHUB_BUTTON_NAME_PATTERN = /connect (?:to )?github/i;
const CONNECT_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;

const disconnectedWireRow: WireBranchRow = {
  ...wireRow,
  id: "unknown::feature",
  repoFullName: null,
  prNumber: null,
  prTitle: null,
  prState: null,
  prUrl: null,
};

let listItems: WireBranchRow[] = [wireRow];
let sessionCostUsd: Record<string, number> | undefined;
const listMock = vi.fn();

const dataSource: BranchesDataSource = {
  scope: "local",
  list: listMock,
  detail: () => new Promise<never>(() => undefined),
  comments: () => new Promise<never>(() => undefined),
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<BranchUsageSummary>(() => undefined),
  analytics: () => Promise.resolve(makeBranchAnalytics()),
};

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

let desktopApiDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  useSharedDateRangeMock.mockReturnValue({
    dateRange: "all",
    setDateRange: setSharedDateRangeMock,
  });
  listItems = [wireRow];
  sessionCostUsd = undefined;
  listMock.mockImplementation(() =>
    Promise.resolve({
      items: listItems,
      total: listItems.length,
      viewerScope: BranchViewerScope.Self,
      ...(sessionCostUsd ? { sessionCostUsd } : {}),
    })
  );
  beginSignInMock.mockResolvedValue({ ok: true });
  openGitHubConnectMock.mockResolvedValue({
    ok: true,
    url: "http://localhost:3000/api/integrations/github?returnTo=%2Fbranches",
  });
  useDesktopAuthMock.mockReturnValue({
    state: {
      status: "authenticated",
      userId: "user-1",
      organizationId: "org-1",
    },
    beginSignIn: beginSignInMock,
  });
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { openGitHubConnect: openGitHubConnectMock },
  });
});

afterEach(() => {
  if (desktopApiDescriptor) {
    Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("BranchesView GitHub connect affordance (ISS-11274)", () => {
  it("resolves the shipped connect control through these locators", () => {
    render(
      <ConnectGitHubIndicator
        connect={{
          action: GitHubConnectAction.Connect,
          onConnect: () => undefined,
        }}
        variant={GatedMetricIndicatorVariant.Centered}
      />
    );

    expect(screen.getByText(CONNECT_EXPLANATION)).toBeDefined();
    expect(
      screen.getByRole("button", { name: CONNECT_GITHUB_BUTTON_NAME_PATTERN })
    ).toBeDefined();
  });

  it("offers no connect-GitHub control for a corpus with no repo identity", async () => {
    listItems = [disconnectedWireRow];
    renderView(dataSource);

    expect(
      await screen.findByRole("region", { name: "Branches" })
    ).toBeDefined();

    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: CONNECT_GITHUB_BUTTON_NAME_PATTERN,
      })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: CONNECT_GITHUB_BUTTON_NAME_PATTERN })
    ).toBeNull();
    expect(openGitHubConnectMock).not.toHaveBeenCalled();
  });
});
