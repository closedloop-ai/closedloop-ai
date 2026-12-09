import { BranchListCapability } from "@repo/api/src/types/branch-list-contract";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it, vi } from "vitest";
import {
  branchListHasCompletePopulation,
  isBranchPageDataPresentationPending,
  resolveBranchPageState,
  selectPresentedBranchPageData,
  shouldWithholdBranchPageData,
} from "../branch-page-state";
import {
  type BranchRow,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
} from "../branch-row";

describe("branchListHasCompletePopulation", () => {
  it("requires a response whose items cover the served total without continuation", () => {
    expect(
      branchListHasCompletePopulation({
        hasMore: false,
        items: [branchRow("a", "2026-08-20T00:00:00Z")],
        total: 1,
      })
    ).toBe(true);
    expect(branchListHasCompletePopulation(undefined)).toBe(false);
    expect(
      branchListHasCompletePopulation({
        hasMore: true,
        items: [branchRow("a", "2026-08-20T00:00:00Z")],
        total: 1,
      })
    ).toBe(false);
    expect(
      branchListHasCompletePopulation({
        hasMore: false,
        items: [branchRow("a", "2026-08-20T00:00:00Z")],
        total: 2,
      })
    ).toBe(false);
  });
});

describe("shouldWithholdBranchPageData", () => {
  it.each([
    { placeholder: true, withheld: true },
    { placeholder: false, withheld: false },
  ])(
    "returns $withheld when placeholder data is $placeholder",
    ({ placeholder, withheld }) => {
      expect(
        shouldWithholdBranchPageData({
          isPlaceholderData: placeholder,
          isViewReady: true,
        })
      ).toBe(withheld);
    }
  );

  it("withholds a server-produced placeholder", () => {
    expect(
      shouldWithholdBranchPageData({
        isPlaceholderData: true,
        isViewReady: true,
        pageData: serverProducedPageData,
      })
    ).toBe(true);
  });

  it("withholds settled complete-corpus data until the view has restored", () => {
    expect(
      shouldWithholdBranchPageData({
        isPlaceholderData: false,
        isViewReady: false,
      })
    ).toBe(true);
  });

  it("presents that same data once the view has restored", () => {
    expect(
      shouldWithholdBranchPageData({
        isPlaceholderData: false,
        isViewReady: true,
      })
    ).toBe(false);
  });
});

describe("selectPresentedBranchPageData", () => {
  const previousData = { cohort: "previous" };

  it("removes previous-key placeholder data from presentation", () => {
    expect(
      selectPresentedBranchPageData(serverProducedPageData, {
        isPlaceholderData: true,
        isViewReady: true,
      })
    ).toBeUndefined();
  });

  it("keeps matching-key cached server data", () => {
    expect(
      selectPresentedBranchPageData(previousData, {
        isPlaceholderData: false,
        isViewReady: true,
      })
    ).toBe(previousData);
  });

  it("removes legacy complete-corpus placeholder data", () => {
    expect(
      selectPresentedBranchPageData(previousData, {
        isPlaceholderData: true,
        isViewReady: true,
      })
    ).toBeUndefined();
  });

  it("removes cached data whose window the restore has not confirmed", () => {
    expect(
      selectPresentedBranchPageData(previousData, {
        isPlaceholderData: false,
        isViewReady: false,
      })
    ).toBeUndefined();
  });
});

describe("isBranchPageDataPresentationPending", () => {
  it("treats placeholder data as loading", () => {
    expect(
      isBranchPageDataPresentationPending({
        isPending: false,
        isPlaceholderData: true,
        isError: false,
        isViewReady: true,
        pageData: serverProducedPageData,
      })
    ).toBe(true);
  });

  it("lets a rejected server placeholder render Retry", () => {
    expect(
      isBranchPageDataPresentationPending({
        isPending: false,
        isPlaceholderData: true,
        isError: true,
        isViewReady: true,
        pageData: serverProducedPageData,
      })
    ).toBe(false);
  });

  it("withholds legacy placeholder data as loading", () => {
    expect(
      isBranchPageDataPresentationPending({
        isPending: false,
        isPlaceholderData: true,
        isError: false,
        isViewReady: true,
      })
    ).toBe(true);
  });

  it("reports loading while the view restores over settled data", () => {
    expect(
      isBranchPageDataPresentationPending({
        isPending: false,
        isPlaceholderData: false,
        isError: false,
        isViewReady: false,
      })
    ).toBe(true);
  });

  it("still surfaces an error raised before the view restored", () => {
    expect(
      isBranchPageDataPresentationPending({
        isPending: false,
        isPlaceholderData: false,
        isError: true,
        isViewReady: false,
      })
    ).toBe(false);
  });
});

describe("resolveBranchPageState", () => {
  it("keeps the controls' filters, handlers and page while no page is on hand", () => {
    const server = {
      ...controls(2),
      filters: { ...DEFAULT_BRANCH_FILTERS, names: ["selected-key"] },
    };

    const state = resolveBranchPageState({
      server,
      data: undefined,
      rows: [],
      pageSize: 20,
    });

    expect(state.filters.names).toEqual(["selected-key"]);
    expect(state.setPage).toBe(server.setPage);
    expect(state.handleFiltersChange).toBe(server.handleFiltersChange);
    expect(state).toMatchObject({ page: 2, total: 0, from: 0, to: 0 });
  });

  it("writes a grouping gesture's URL through the server controls", () => {
    const server = controls(0);
    const state = resolveBranchPageState({
      server,
      data: undefined,
      rows: [],
      pageSize: 20,
    });
    const collapsed = { "repo|": ["acme/web"] };

    state.handleCollapsedGroupsChange(collapsed);
    state.handleGroupingChange(EMPTY_TABLE_GROUPING);

    expect(server.commitCollapsedGroups).toHaveBeenCalledWith(collapsed);
    expect(server.commitGrouping).toHaveBeenCalledWith(EMPTY_TABLE_GROUPING);
    expect(server.replaceViewParams).toHaveBeenCalledTimes(2);
  });

  it("derives server page and empty range values from response metadata", () => {
    const row = branchRow("row", "2026-08-20T00:00:00Z");
    const populated = resolveBranchPageState({
      server: controls(0),
      data: {
        items: [row],
        total: 45,
        pageInfo: { offset: 25, limit: 25 },
      },
      rows: [row],
      pageSize: 20,
    });
    expect(populated).toMatchObject({
      page: 1,
      pageSize: 25,
      total: 45,
      totalPages: 2,
      from: 26,
      to: 45,
      filteredRows: [row],
      pagedRows: [row],
    });

    const empty = resolveBranchPageState({
      server: controls(0),
      data: undefined,
      rows: [],
      pageSize: 20,
    });
    expect(empty).toMatchObject({
      total: 0,
      from: 0,
      to: 0,
      page: 0,
      pageSize: 20,
    });
  });
});

const serverProducedPageData = {
  list: {
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
    },
  },
};

function controls(page: number) {
  return {
    filters: DEFAULT_BRANCH_FILTERS,
    page,
    setPage: vi.fn(),
    handleFiltersChange: vi.fn(),
    replaceViewParams: vi.fn(),
    commitCollapsedGroups: vi.fn(),
    commitGrouping: vi.fn(),
  };
}

function branchRow(id: string, lastActivityAt: string): BranchRow {
  return {
    id,
    branchName: id,
    baseBranch: "main",
    repo: "org/repo",
    owner: "Ada",
    status: BranchRowStatus.Open,
    prNumber: null,
    prTitle: null,
    prUrl: null,
    prState: null,
    checksPassed: null,
    checksTotal: null,
    checksStatus: null,
    behind: null,
    ahead: null,
    additions: null,
    deletions: null,
    sessionCount: 0,
    commentCount: null,
    lastActivityLabel: "now",
    lastActivityAt,
  };
}
