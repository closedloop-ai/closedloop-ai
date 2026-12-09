import type {
  BranchListResponse,
  BranchQueryFilters,
} from "@repo/api/src/types/branch";
import {
  BranchListCohortScope,
  branchListCohortKey,
  completeBranchLastActiveCohort,
} from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListFacetAvailability,
  BranchListPageMode,
  type BranchListServerPageSize,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import type { BranchCohortNoticeModel } from "@repo/app/branches/lib/branch-cohort-transparency";
import { BranchCohortNoticeKind } from "@repo/app/branches/lib/branch-cohort-transparency";
import { BRANCH_PAGE_SIZE } from "@repo/app/branches/lib/branch-filter-params";
import {
  BranchSortDir,
  BranchSortKey,
} from "@repo/app/branches/lib/branch-sort-group";
import { BRANCHES_LIST_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { branchesRangeReadout } from "@repo/app/branches/lib/branches-range-readout";
import { makeBranchServerPage } from "@repo/app/branches/test-fixtures/branch-server-page-fixture";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  DEFAULT_DATE_RANGE,
  getStableUtcDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { TABLE_PAGE_SIZE_OPTIONS } from "@repo/design-system/components/ui/table-page-size-select";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BranchesPage from "../page";
import {
  headlineCardLabel,
  headlineCardText,
  makeBranchRow,
  makeCompleteSummaryAnalytics,
  makeListResponse,
  pageDataResult,
  RECENT_ACTIVITY_AT,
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
const { cohortNoticeMock } = vi.hoisted(() => ({
  cohortNoticeMock: vi.fn(),
}));
const { statusOrderingGateMock } = vi.hoisted(() => ({
  statusOrderingGateMock: vi.fn(() => ({ enabled: false, isReady: true })),
}));
const { optionalFlagMock } = vi.hoisted(() => ({
  optionalFlagMock: vi.fn<(flag: string) => boolean>(() => false),
}));
const { setViewContextProperty } = vi.hoisted(() => ({
  setViewContextProperty: vi.fn(),
}));

vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty },
}));
const RETRY_BUTTON_NAME_PATTERN = /retry/i;
const ONE_ITEM_READOUT_PATTERN = /of 1/i;

const STRETCH_BASIS_CLASS = "basis-[var(--summary-card-min)]";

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

vi.mock("@repo/app/branches/components/branch-cohort-notice", () => ({
  BranchCohortNotice: (props: { model: BranchCohortNoticeModel }) => {
    cohortNoticeMock(props);
    return null;
  },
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

vi.mock("@repo/design-system/components/ui/select", () => ({
  Select: ({
    children,
    disabled,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      disabled={disabled}
      onChange={(event) => onValueChange(event.currentTarget.value)}
      value={value}
    >
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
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
  useFeatureFlagEnabledOptional: (flag: string) => optionalFlagMock(flag),
  useFeatureFlagGate: (flag: string) => {
    if (flag === ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY) {
      return statusOrderingGateMock();
    }
    return { enabled: false, isReady: true };
  },
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

const fixtureActivity = new Date(RECENT_ACTIVITY_AT);
const FIRST_READ = new Date(
  Date.UTC(
    fixtureActivity.getUTCFullYear(),
    fixtureActivity.getUTCMonth(),
    fixtureActivity.getUTCDate(),
    12
  )
);

const SECOND_READ = new Date(FIRST_READ.getTime() + 270);

const NEXT_DAY_READ = new Date(FIRST_READ.getTime() + 86_400_000);

const SERVER_PAGE_NOW = "2026-08-19T12:00:00.000Z";
const SERVER_PAGE_ROW_ACTIVITY = "2026-08-20T12:00:00.000Z";

const BOUNDED_COHORT_BRANCH_NAME = "feature/bounded-cohort";
const BOUNDED_COHORT_TOTAL = 3;
const BOUNDED_COHORT_RETAINED = 1;
const ROWS_PER_PAGE_25_OPTION = "25 / page";
const ROWS_PER_PAGE_100_OPTION = "100 / page";
const ROWS_PER_PAGE_50_OPTION = "50 / page";

const BRANCHES_SAVED_VIEW_KEY_PREFIX = "branches:saved-view:";
const BRANCHES_WEB_APPROVED_VIEW_KEY = "branches:web:approved";
const SAVED_VIEW_USER_ID = "user_alice";

const SAVED_VIEW_RANGE = "90d";

type PageDataOptions = { enabled?: boolean };

function pageDataCalls() {
  return useBranchesPageDataMock.mock.calls as [
    Record<string, unknown>,
    PageDataOptions,
    unknown,
  ][];
}

function renderAt(now: Date, wrapper?: (node: ReactNode) => ReactNode) {
  vi.setSystemTime(now);
  const page = <BranchesPage />;
  return render(wrapper ? wrapper(page) : page);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  headerMock.mockReset();
  apiPostMock.mockReset();
  searchParamsMock.mockReset();
  useBranchesPageDataMock.mockReset();
  navigationReplaceMock.mockReset();
  invalidateQueriesMock.mockReset();
  cohortNoticeMock.mockReset();
  statusOrderingGateMock.mockReturnValue({ enabled: false, isReady: true });
  optionalFlagMock.mockReset();
  optionalFlagMock.mockReturnValue(false);
  headerMock.mockImplementation(renderHeaderMock);
  useBranchesPageDataMock.mockReturnValue(
    pageDataResult({ list: makeListResponse([makeBranchRow()]) })
  );
  apiPostMock.mockResolvedValue({});
  searchParamsMock.mockReturnValue(new URLSearchParams());
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("BranchesPage query-key stability (ISS-4655 cause 1)", () => {
  it("waits for the rollout gate and requests exactly one fixed Product page", () => {
    const resolved = createStaticAuthAdapter({ userId: "user_alice" });
    const view = renderAt(FIRST_READ, (node) => (
      <AuthAdapterProvider adapter={resolved}>{node}</AuthAdapterProvider>
    ));

    expect(pageDataCalls().at(-1)?.[0]).toMatchObject({
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_PAGE_SIZE,
      offset: 0,
      sortKey: BranchListSortKey.LastActivity,
      sortDir: BranchListSortDirection.Desc,
    });
    expect(pageDataCalls().at(-1)?.[1].enabled).toBe(true);
    view.unmount();
  });

  it("sends byte-identical filters for two mounts 270ms apart", () => {
    const first = renderAt(FIRST_READ);
    const firstFilters = pageDataCalls()[0][0];
    first.unmount();

    useBranchesPageDataMock.mockClear();
    const second = renderAt(SECOND_READ);
    const secondFilters = pageDataCalls()[0][0];
    second.unmount();

    expect(secondFilters).toEqual(firstFilters);

    expect(firstFilters.startDate).toBe(
      getStableUtcDateWindowForRange(DEFAULT_DATE_RANGE, FIRST_READ).startDate
    );
  });

  it("renders the fixture row inside the window it computes", () => {
    const view = renderAt(FIRST_READ);
    expect(screen.getByText("feature/web-branches")).toBeInTheDocument();
    view.unmount();
  });

  it("still moves the window when the UTC day rolls over", () => {
    const first = renderAt(FIRST_READ);
    const firstFilters = pageDataCalls()[0][0];
    first.unmount();

    useBranchesPageDataMock.mockClear();
    const second = renderAt(NEXT_DAY_READ);
    const secondFilters = pageDataCalls()[0][0];
    second.unmount();

    expect(secondFilters).not.toEqual(firstFilters);
  });
});

describe("BranchesPage server-page offset repair", () => {
  it("repairs a deep-linked page when the served page is empty", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("page=6"));
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeBranchServerPage([]),
        analytics: makeCompleteSummaryAnalytics(),
      })
    );

    const view = renderAt(FIRST_READ);

    await waitFor(() =>
      expect(navigationReplaceMock).toHaveBeenLastCalledWith("/acme/branches", {
        scroll: false,
      })
    );
    view.unmount();
  });
});

describe("BranchesPage Grid Table v2 surface swap (ISS-7053)", () => {
  it("uses the shared page-size ladder without adding a Branches search box", async () => {
    searchParamsMock.mockReturnValue(new URLSearchParams("page=2"));

    const rows = Array.from({ length: 47 }, (_value, index) =>
      makeBranchRow({
        id: `branch-${index}`,
        branchName: `feature/web-branches-${index}`,
      })
    );
    useBranchesPageDataMock.mockImplementation(
      (filters: { limit: BranchListServerPageSize; offset: number }) => {
        const page = makeBranchServerPage(
          rows.slice(filters.offset, filters.offset + filters.limit)
        );
        return pageDataResult({
          list: {
            ...page,
            total: rows.length,
            pageInfo: {
              capability: BranchListCapability.ServerPaginationV1,
              limit: filters.limit,
              offset: filters.offset,
              requestedOffset: filters.offset,
              now: FIRST_READ.toISOString(),
            },
          },
          analytics: makeCompleteSummaryAnalytics(),
        });
      }
    );

    const view = renderAt(FIRST_READ);

    expect(pageDataCalls().at(-1)?.[0]).toMatchObject({
      limit: TABLE_PAGE_SIZE_OPTIONS[0],
      offset: 25,
      pageMode: BranchListPageMode.Server,
    });
    expect(screen.getByText("26–47 of 47")).toBeInTheDocument();
    const scrollRegion = screen.getByRole("region", { name: "Branches" });
    expect(scrollRegion).toHaveAttribute(
      "data-testid",
      "branches-scroll-container"
    );
    expect(scrollRegion).toHaveAttribute("tabindex", "0");
    const summaryCardRow = headlineCardLabel().closest("[data-density]");

    expect(summaryCardRow).toHaveClass("flex", "overflow-x-auto");
    expect(summaryCardRow).not.toHaveClass("grid");
    const firstCard = summaryCardRow?.querySelector('[data-slot="card"]');
    expect(firstCard).toHaveClass("grow", "shrink-0", STRETCH_BASIS_CLASS);
    expect(firstCard).not.toHaveClass("w-full");
    expect(screen.queryByRole("searchbox")).toBeNull();

    const fiftyPerPage = await screen.findByRole("option", {
      name: ROWS_PER_PAGE_50_OPTION,
    });
    const pageSizeSelect = fiftyPerPage.closest("select") as HTMLSelectElement;
    fireEvent.change(pageSizeSelect, { target: { value: "50" } });

    await waitFor(() =>
      expect(pageDataCalls().at(-1)?.[0]).toMatchObject({
        limit: 50,
        offset: 0,
        pageMode: BranchListPageMode.Server,
      })
    );
    expect(navigationReplaceMock).toHaveBeenLastCalledWith(
      "/acme/branches?pageSize=50",
      { scroll: false }
    );

    const hundredPerPage = await screen.findByRole("option", {
      name: ROWS_PER_PAGE_100_OPTION,
    });
    const updatedPageSizeSelect = hundredPerPage.closest(
      "select"
    ) as HTMLSelectElement;
    fireEvent.change(updatedPageSizeSelect, { target: { value: "100" } });

    await waitFor(() =>
      expect(pageDataCalls().at(-1)?.[0]).toMatchObject({
        limit: 100,
        offset: 0,
        pageMode: BranchListPageMode.Server,
      })
    );
    expect(navigationReplaceMock).toHaveBeenLastCalledWith(
      "/acme/branches?pageSize=100",
      { scroll: false }
    );
    view.unmount();
  });

  it("keeps the v2 page-size footer mounted but disabled while server placeholder rows are withheld", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeServerPageListResponse("feature/server-before-toggle"),
        isPlaceholderData: true,
      })
    );

    const view = renderAt(FIRST_READ);

    expect(screen.getByText(BRANCHES_LIST_LOADING_LABEL)).toBeInTheDocument();
    const rowsPerPage = screen
      .getByRole("option", { name: ROWS_PER_PAGE_25_OPTION })
      .closest("select");
    expect(rowsPerPage).toBeDisabled();
    expect(screen.queryByText("feature/server-before-toggle")).toBeNull();
    // The selection announcement is independent of the range readout.
    const announcements = screen
      .getAllByRole("status")
      .map((status) => status.textContent?.trim());
    expect(announcements).toContain(BRANCHES_LIST_LOADING_LABEL);
    expect(announcements).not.toContain(
      branchesRangeReadout({ from: 1, to: 1 }, 1)
    );
    view.unmount();
  });
});

describe("BranchesPage server placeholder presentation (ISS-7197)", () => {
  it("withholds the previous cohort until the selected key settles", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([
          makeBranchRow({ branchName: "feature/previous-window" }),
        ]),
        isPlaceholderData: true,
      })
    );

    renderAt(FIRST_READ);

    expect(screen.getByText(BRANCHES_LIST_LOADING_LABEL)).toBeInTheDocument();
    expect(
      screen.queryByText("feature/previous-window")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: ONE_ITEM_READOUT_PATTERN })
    ).not.toBeInTheDocument();

    expect(
      headlineCardLabel()
        .closest('[data-slot="card"]')
        ?.querySelector('[data-slot="card-title"] [data-slot="skeleton"]')
    ).not.toBeNull();
    expect(headlineCardText()).not.toContain("1");
  });

  it("shows error and Retry without restoring previous-key data", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([
          makeBranchRow({ branchName: "feature/previous-window" }),
        ]),
        isError: true,
        isPlaceholderData: true,
      })
    );

    renderAt(FIRST_READ);

    expect(screen.getByText("Couldn't load branches")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RETRY_BUTTON_NAME_PATTERN })
    ).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCHES_LIST_LOADING_LABEL)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("feature/previous-window")
    ).not.toBeInTheDocument();
  });

  it("withholds complete-list placeholder rows after server paging graduates", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([
          makeBranchRow({ branchName: "feature/legacy-placeholder" }),
        ]),
        isPlaceholderData: true,
      })
    );

    renderAt(FIRST_READ);

    expect(screen.getByText(BRANCHES_LIST_LOADING_LABEL)).toBeInTheDocument();
    expect(
      screen.queryByText("feature/legacy-placeholder")
    ).not.toBeInTheDocument();
  });

  it("withholds a server-produced placeholder on the bounded server-page path", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeServerPageListResponse("feature/server-before-toggle"),
        isPlaceholderData: true,
      })
    );

    renderAt(FIRST_READ);

    expect(screen.getByText(BRANCHES_LIST_LOADING_LABEL)).toBeInTheDocument();
    expect(
      screen.queryByText("feature/server-before-toggle")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: ONE_ITEM_READOUT_PATTERN })
    ).not.toBeInTheDocument();
  });

  it("renders matching-key cached data on the server-page path", () => {
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: makeListResponse([
          makeBranchRow({ branchName: "feature/matching-cache" }),
        ]),
      })
    );

    renderAt(FIRST_READ);

    expect(screen.getByText("feature/matching-cache")).toBeInTheDocument();
    expect(
      screen.queryByText(BRANCHES_LIST_LOADING_LABEL)
    ).not.toBeInTheDocument();
  });

  it("keys the cohort comparison from the filter set it read", () => {
    optionalFlagMock.mockImplementation(
      (flag) => flag === BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY
    );
    useBranchesPageDataMock.mockImplementation((filters: BranchQueryFilters) =>
      pageDataResult({ list: makeBoundedCohortPage(filters) })
    );

    renderAt(FIRST_READ);

    expect(screen.getByText(BOUNDED_COHORT_BRANCH_NAME)).toBeInTheDocument();
    expect(lastCohortNoticeModel()).toEqual({
      kind: BranchCohortNoticeKind.Complete,
      total: BOUNDED_COHORT_TOTAL,
      knownInWindow: BOUNDED_COHORT_TOTAL - BOUNDED_COHORT_RETAINED,
      retainedUnavailable: BOUNDED_COHORT_RETAINED,
    });
  });
});

describe("BranchesPage producer-clock presentation (ISS-10350)", () => {
  const PRODUCER_NOW = new Date(FIRST_READ.getTime() + 120_000).toISOString();
  const BEFORE_PRODUCER_NOW = new Date(
    FIRST_READ.getTime() + 60_000
  ).toISOString();
  const AFTER_PRODUCER_NOW = new Date(
    FIRST_READ.getTime() + 180_000
  ).toISOString();
  const CLOCK_BRANCH_NAME = "feature/producer-clock";

  function renderRowSettledAt(lastActivityAt: string) {
    optionalFlagMock.mockImplementation(
      (flag) => flag === BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY
    );
    useBranchesPageDataMock.mockReturnValue(
      pageDataResult({
        list: {
          ...makeListResponse([
            makeBranchRow({
              branchName: CLOCK_BRANCH_NAME,
              lastActivityAt,
            }),
          ]),
          lastActiveCohort: completeBranchLastActiveCohort({
            scope: BranchListCohortScope.RequestFilters,
            cohortKey: branchListCohortKey({}),
            evaluationNow: new Date(PRODUCER_NOW),
            total: 1,
            retainedUnavailable: 0,
          }),
        },
      })
    );

    renderAt(FIRST_READ);
  }

  it("keeps a row the producer's clock says already settled", () => {
    renderRowSettledAt(BEFORE_PRODUCER_NOW);

    expect(screen.getByText(CLOCK_BRANCH_NAME)).toBeInTheDocument();
    expect(lastCohortNoticeModel()).toEqual({
      kind: BranchCohortNoticeKind.Hidden,
      total: 1,
    });
  });

  it("still reports a row that settled after the producer's own instant", () => {
    renderRowSettledAt(AFTER_PRODUCER_NOW);

    expect(screen.getByText(CLOCK_BRANCH_NAME)).toBeInTheDocument();
    expect(lastCohortNoticeModel()).toEqual({
      kind: BranchCohortNoticeKind.Complete,
      total: 1,
      knownInWindow: 0,
      retainedUnavailable: 1,
    });
  });
});

describe("BranchesPage restore gating (ISS-4655 cause 2)", () => {
  it("does not read while auth is hydrating and the saved window is unknown", () => {
    const hydrating = createStaticAuthAdapter({ isLoaded: false });
    const view = renderAt(FIRST_READ, (node) => (
      <AuthAdapterProvider adapter={hydrating}>{node}</AuthAdapterProvider>
    ));

    const calls = pageDataCalls();
    expect(calls.length).toBeGreaterThan(0);

    for (const [, options] of calls) {
      expect(options.enabled).toBe(false);
    }
    view.unmount();
  });

  it("reads once auth has resolved and the view has restored", () => {
    const resolved = createStaticAuthAdapter({ userId: "user_alice" });
    const view = renderAt(FIRST_READ, (node) => (
      <AuthAdapterProvider adapter={resolved}>{node}</AuthAdapterProvider>
    ));

    const calls = pageDataCalls();
    expect(calls.at(-1)?.[1].enabled).toBe(true);
    view.unmount();
  });
});

describe("BranchesPage status-ordering readiness (ISS-9437)", () => {
  it("does not read while the status-ordering flag is still unresolved", () => {
    statusOrderingGateMock.mockReturnValue({ enabled: false, isReady: false });

    const view = renderAt(FIRST_READ);

    const calls = pageDataCalls();
    expect(calls.length).toBeGreaterThan(0);

    for (const [, options] of calls) {
      expect(options.enabled).toBe(false);
    }
    view.unmount();
  });

  it("reads once the status-ordering flag has resolved", () => {
    statusOrderingGateMock.mockReturnValue({ enabled: false, isReady: true });

    const view = renderAt(FIRST_READ);

    expect(pageDataCalls().at(-1)?.[1].enabled).toBe(true);
    view.unmount();
  });
});

describe("BranchesPage RUM range attribute (ISS-7250)", () => {
  it("retags its view when the operator picks a different window", async () => {
    setViewContextProperty.mockReset();
    const view = renderAt(FIRST_READ);
    expect(setViewContextProperty).toHaveBeenCalledWith("range_days", "7");

    await userEvent.click(screen.getByRole("radio", { name: "Last 90 days" }));

    expect(setViewContextProperty).toHaveBeenCalledWith("range_days", "90");
    view.unmount();
  });

  it("writes no range at all until the saved 90d view has restored", () => {
    setViewContextProperty.mockReset();
    localStorage.setItem(
      `${BRANCHES_SAVED_VIEW_KEY_PREFIX}${BRANCHES_WEB_APPROVED_VIEW_KEY}:u:${SAVED_VIEW_USER_ID}`,
      JSON.stringify({
        sortKey: BranchSortKey.LastActivity,
        sortDir: BranchSortDir.Desc,
        dateRange: SAVED_VIEW_RANGE,
        hiddenColumns: [],
        columnOrder: [],
        columnWidths: {},
      })
    );
    const resolved = createStaticAuthAdapter({ userId: SAVED_VIEW_USER_ID });

    const view = renderAt(FIRST_READ, (node) => (
      <AuthAdapterProvider adapter={resolved}>{node}</AuthAdapterProvider>
    ));

    expect(setViewContextProperty.mock.calls).toEqual([["range_days", "90"]]);
    view.unmount();
  });
});

function lastCohortNoticeModel(): BranchCohortNoticeModel {
  const props = cohortNoticeMock.mock.lastCall?.[0] as
    | { model: BranchCohortNoticeModel }
    | undefined;
  if (!props) {
    throw new Error("Branch cohort notice did not render");
  }
  return props.model;
}

function makeBoundedCohortPage(
  filters: BranchQueryFilters
): BranchListResponse {
  return {
    ...makeServerPageListResponse(BOUNDED_COHORT_BRANCH_NAME),
    total: BOUNDED_COHORT_TOTAL,
    hasMore: true,
    lastActiveCohort: completeBranchLastActiveCohort({
      scope: BranchListCohortScope.RequestFilters,
      cohortKey: branchListCohortKey(filters),
      evaluationNow: new Date(SERVER_PAGE_NOW),
      total: BOUNDED_COHORT_TOTAL,
      retainedUnavailable: BOUNDED_COHORT_RETAINED,
    }),
  };
}

function makeServerPageListResponse(branchName: string): BranchListResponse {
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    ...makeListResponse([
      makeBranchRow({ branchName, lastActivityAt: SERVER_PAGE_ROW_ACTIVITY }),
    ]),
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      requestedOffset: 0,
      now: SERVER_PAGE_NOW,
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
