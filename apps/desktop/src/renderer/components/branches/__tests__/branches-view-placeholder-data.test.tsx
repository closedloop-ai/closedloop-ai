import {
  type BranchListResponse,
  type BranchUsageSummary,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListFacetAvailability,
} from "@repo/api/src/types/branch-list-contract";
import { unavailableBranchTraceResult } from "@repo/api/src/types/branch-trace";
import { BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY } from "@repo/api/src/types/branches-cohort-transparency-flag";
import { makeBranchAnalytics } from "@repo/app/branches/components/branch-analytics-fixtures";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import {
  BRANCH_NAME_COLUMN_ID,
  branchColumnLabel,
} from "@repo/app/branches/lib/branch-column-view-model";
import { BRANCHES_LIST_LOADING_LABEL } from "@repo/app/branches/lib/branches-list-loading-labels";
import { act, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderView, wireRow } from "./test-helpers";

const { summaryCardsPropsMock, toolbarPropsMock } = vi.hoisted(() => ({
  summaryCardsPropsMock: vi.fn(),
  toolbarPropsMock: vi.fn(),
}));
const RETRY_BUTTON_NAME_PATTERN = /retry/i;

vi.mock("@repo/app/branches/components/branches-summary-cards", () => ({
  BranchesSummaryCards: (props: unknown) => {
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
    BranchesListToolbarV2: (props: unknown) => {
      toolbarPropsMock(props);
      return null;
    },
  })
);

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: () => {
    const [dateRange, setDateRange] = useState<BranchDateRange>("90d");
    return { dateRange, setDateRange };
  },
}));

vi.mock("../use-desktop-github-connect", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../use-desktop-github-connect")>();
  return {
    ...actual,
    useDesktopGitHubConnect: () => ({
      connectState: actual.DesktopGitHubConnectState.Idle,
      connectGitHub: vi.fn(),
    }),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(RESPONSE_EVALUATION_NOW));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("BranchesView server placeholder presentation (ISS-7197)", () => {
  it("withholds previous data through out-of-order responses and shows only the latest range", async () => {
    const sevenDay = deferredList();
    const thirtyDay = deferredList();
    const list = vi
      .fn<BranchesDataSource["list"]>()
      .mockResolvedValueOnce(serverPageList("feature/previous-90d"))
      .mockReturnValueOnce(sevenDay.promise)
      .mockReturnValueOnce(thirtyDay.promise);

    renderServerView(list);
    expect(await screen.findByText("feature/previous-90d")).toBeTruthy();

    selectRange("7d");
    expect(await screen.findByText(BRANCHES_LIST_LOADING_LABEL)).toBeTruthy();
    expect(screen.queryByText("feature/previous-90d")).toBeNull();
    expect(summaryCardsProps()).toMatchObject({
      analytics: undefined,
      isPending: true,
    });
    expect(toolbarProps()).toMatchObject({ facets: undefined, rows: [] });
    expect(
      screen.getByRole("button", {
        name: branchColumnLabel(BRANCH_NAME_COLUMN_ID),
      })
    ).toBeTruthy();
    expect(screen.queryByText(NET_NEW_BANNER_COPY)).toBeNull();
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).toBeNull();
    expect(heldRange("1–1 of 1")).toEqual(HELD_AND_HIDDEN);

    selectRange("30d");
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    await act(async () => {
      thirtyDay.resolve(serverPageList("feature/latest-30d"));
      await thirtyDay.promise;
    });
    expect(await screen.findByText("feature/latest-30d")).toBeTruthy();
    expect(screen.queryByText("feature/obsolete-7d")).toBeNull();
    expect(screen.queryByText("feature/previous-90d")).toBeNull();
    expect(screen.queryByText(BRANCHES_LIST_LOADING_LABEL)).toBeNull();
    expect(screen.getByRole("button", { name: "Name" })).toBeTruthy();
    expect(screen.queryByText(NET_NEW_BANNER_COPY)).toBeNull();
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).toBeNull();
    expect(screen.getByText("1–1 of 1")).toBeTruthy();
    expect(toolbarProps()).toMatchObject({
      facets: {
        names: {
          options: [
            { id: "feature/latest-30d", label: "feature/latest-30d", count: 1 },
          ],
        },
      },
    });

    await act(async () => {
      sevenDay.resolve(serverPageList("feature/obsolete-7d"));
      await sevenDay.promise;
    });
    expect(screen.getByText("feature/latest-30d")).toBeTruthy();
    expect(screen.queryByText("feature/obsolete-7d")).toBeNull();
    expect(screen.queryByText("feature/previous-90d")).toBeNull();
    expect(screen.queryByText(BRANCHES_LIST_LOADING_LABEL)).toBeNull();
    expect(screen.getByText("1–1 of 1")).toBeTruthy();
    expect(screen.queryByText(NET_NEW_BANNER_COPY)).toBeNull();
  });

  it("shows error and Retry without restoring rejected previous-key data", async () => {
    const sevenDay = deferredList();
    const list = vi
      .fn<BranchesDataSource["list"]>()
      .mockResolvedValueOnce(serverPageList("feature/previous-90d"))
      .mockReturnValueOnce(sevenDay.promise);

    renderServerView(list);
    expect(await screen.findByText("feature/previous-90d")).toBeTruthy();
    selectRange("7d");
    expect(await screen.findByText(BRANCHES_LIST_LOADING_LABEL)).toBeTruthy();

    await act(async () => {
      sevenDay.reject(new Error("selected range unavailable"));
      await Promise.resolve();
    });

    expect(await screen.findByText("Couldn't load branches")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: RETRY_BUTTON_NAME_PATTERN })
    ).toBeTruthy();
    expect(screen.queryByText("feature/previous-90d")).toBeNull();
    expect(screen.queryByText(BRANCHES_LIST_LOADING_LABEL)).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: branchColumnLabel(BRANCH_NAME_COLUMN_ID),
      })
    ).toBeNull();
    expect(screen.queryByText(NET_NEW_BANNER_COPY)).toBeNull();
    expect(screen.queryByText(COHORT_CLAIM_PATTERN)).toBeNull();
  });

  it("renders matching-key cached data when returning to the settled range", async () => {
    const sevenDay = deferredList();
    const list = vi
      .fn<BranchesDataSource["list"]>()
      .mockResolvedValueOnce(serverPageList("feature/cached-90d"))
      .mockReturnValueOnce(sevenDay.promise);

    renderServerView(list);
    expect(await screen.findByText("feature/cached-90d")).toBeTruthy();
    selectRange("7d");
    expect(await screen.findByText(BRANCHES_LIST_LOADING_LABEL)).toBeTruthy();

    selectRange("90d");
    expect(await screen.findByText("feature/cached-90d")).toBeTruthy();
    expect(screen.queryByText(BRANCHES_LIST_LOADING_LABEL)).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("withholds previous legacy fallback rows during default range changes", async () => {
    const sevenDay = deferredList();
    const list = vi
      .fn<BranchesDataSource["list"]>()
      .mockResolvedValueOnce(legacyPageList("feature/legacy-90d"))
      .mockReturnValueOnce(sevenDay.promise);

    renderView({ ...baseDataSource, list });
    expect(await screen.findByText("feature/legacy-90d")).toBeTruthy();
    selectRange("7d");

    expect(await screen.findByText(BRANCHES_LIST_LOADING_LABEL)).toBeTruthy();
    expect(screen.queryByText("feature/legacy-90d")).toBeNull();
  });

  it("withholds a previous server page by default", async () => {
    const sevenDay = deferredList();
    const list = vi
      .fn<BranchesDataSource["list"]>()
      .mockResolvedValueOnce(serverPageList("feature/server-before-toggle"))
      .mockReturnValueOnce(sevenDay.promise);

    renderView({ ...baseDataSource, list });
    expect(
      await screen.findByText("feature/server-before-toggle")
    ).toBeTruthy();
    selectRange("7d");

    expect(await screen.findByText(BRANCHES_LIST_LOADING_LABEL)).toBeTruthy();
    expect(screen.queryByText("feature/server-before-toggle")).toBeNull();
    expect(heldRange("1–1 of 1")).toEqual(HELD_AND_HIDDEN);
  });

  it("tells the summary row the read is serving the previous scope", async () => {
    const sevenDay = deferredList();
    const list = vi
      .fn<BranchesDataSource["list"]>()
      .mockResolvedValueOnce(serverPageList("feature/previous-90d"))
      .mockReturnValueOnce(sevenDay.promise);

    renderServerView(list);
    expect(await screen.findByText("feature/previous-90d")).toBeTruthy();
    expect(summaryCardsProps()).toMatchObject({ isReloading: false });

    selectRange("7d");
    expect(await screen.findByText(BRANCHES_LIST_LOADING_LABEL)).toBeTruthy();
    expect(summaryCardsProps()).toMatchObject({ isReloading: true });
  });
});

type BranchDateRange = "7d" | "30d" | "90d" | "all";

const baseDataSource: BranchesDataSource = {
  scope: "local",
  list: () => new Promise<never>(() => undefined),
  detail: () => new Promise<never>(() => undefined),
  comments: () => new Promise<never>(() => undefined),
  trace: () => Promise.resolve(unavailableBranchTraceResult()),
  usage: () => new Promise<BranchUsageSummary>(() => undefined),
  analytics: () => Promise.resolve(makeBranchAnalytics()),
};

function renderServerView(list: BranchesDataSource["list"]): void {
  renderView({ ...baseDataSource, list }, undefined, [
    BRANCHES_COHORT_TRANSPARENCY_FLAG_KEY,
  ]);
}

function selectRange(range: BranchDateRange): void {
  const onDateRangeChange = (
    toolbarProps() as {
      onDateRangeChange: (nextRange: BranchDateRange) => void;
    }
  ).onDateRangeChange;
  act(() => {
    onDateRangeChange(range);
  });
}

function summaryCardsProps(): unknown {
  return summaryCardsPropsMock.mock.lastCall?.[0];
}

function toolbarProps(): unknown {
  const props = toolbarPropsMock.mock.lastCall?.[0];
  if (!props) {
    throw new Error("Branches toolbar did not render");
  }
  return props;
}

function deferredList(): {
  promise: Promise<BranchListResponse>;
  resolve: (value: BranchListResponse) => void;
  reject: (reason: unknown) => void;
} {
  let resolvePromise: (value: BranchListResponse) => void = () => undefined;
  let rejectPromise: (reason: unknown) => void = () => undefined;
  const promise = new Promise<BranchListResponse>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function serverPageList(branchName: string): BranchListResponse {
  const nameFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [{ id: branchName, label: branchName, count: 1 }],
  };
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    items: [
      {
        ...wireRow,
        id: `owner%2Frepo::${branchName}`,
        branchName,
        lastActivityAt: ROW_LAST_ACTIVITY_AT,
        prNumber: null,
        prState: null,
        prTitle: null,
        prUrl: null,
      },
    ],
    total: 1,
    viewerScope: BranchViewerScope.Self,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      requestedOffset: 0,
      now: RESPONSE_EVALUATION_NOW,
    },
    facets: {
      names: nameFacet,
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

function legacyPageList(branchName: string): BranchListResponse {
  return {
    items: [
      {
        ...wireRow,
        id: `owner%2Frepo::${branchName}`,
        branchName,
        lastActivityAt: ROW_LAST_ACTIVITY_AT,
        prNumber: null,
        prState: null,
        prTitle: null,
        prUrl: null,
      },
    ],
    total: 1,
    viewerScope: BranchViewerScope.Self,
  };
}

const RESPONSE_EVALUATION_NOW = "2026-08-19T12:00:00.000Z";
const ROW_LAST_ACTIVITY_AT = "2026-08-20T12:00:00.000Z";
const COHORT_CLAIM_PATTERN =
  /Updating Branches for|Couldn't update Branches for/i;
const NET_NEW_BANNER_COPY =
  "These branches are tracked locally with no linked pull request yet — the metrics shown are net-new.";

function heldRange(range: string): {
  copies: number;
  hidden: boolean;
  inStatusRegion: boolean;
  shownCopies: number;
} {
  const copies = screen.queryAllByText(range);
  return {
    copies: copies.length,
    hidden: copies[0]?.classList.contains("invisible") ?? false,
    inStatusRegion: copies[0]?.closest('[role="status"]') != null,
    shownCopies: copies.filter((copy) => !copy.closest(".invisible")).length,
  };
}

const HELD_AND_HIDDEN = {
  copies: 1,
  hidden: true,
  inStatusRegion: true,
  shownCopies: 0,
};
