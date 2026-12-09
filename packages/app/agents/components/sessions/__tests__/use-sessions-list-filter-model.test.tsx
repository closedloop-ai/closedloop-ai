import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type {
  FilterFacetGroup,
  FilterMenuGroup,
} from "@repo/design-system/components/ui/table-filters";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  DateRange,
  DEFAULT_DATE_RANGE,
} from "../../../../shared/lib/format-utils";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../../lib/session-filter-adapter";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  type SessionsListViewPatch,
  type SessionsListViewState,
} from "../sessions-list-view-state";
import { useSessionsListFilterModel } from "../use-sessions-list-filter-model";

type HookInput = Parameters<typeof useSessionsListFilterModel>[0];

const ROW = createSessionTableRowFixture();
const NOT_ALL_TIME = DEFAULT_DATE_RANGE;

function input(overrides: Partial<HookInput> = {}): HookInput {
  return {
    clearAllFilters: vi.fn(),
    customFieldColumns: [],
    customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
    customFields: undefined,
    dateRange: DEFAULT_DATE_RANGE,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    hasSessionsOutsideWindow: undefined,
    includeProjectFilter: false,
    isServerDriven: false,
    resolveOwnerName: undefined,
    resolveProjectName: undefined,
    rows: [ROW],
    scopeUserId: null,
    searchTerm: "",
    sorted: [ROW],
    updateView: vi.fn(),
    usage: undefined,
    ...overrides,
  };
}

function run(overrides: Partial<HookInput> = {}) {
  return renderHook(() => useSessionsListFilterModel(input(overrides))).result
    .current;
}

function groupIds(groups: FilterMenuGroup[] | undefined) {
  return (groups ?? []).map((group) => group.id);
}

function facetGroup(
  groups: FilterMenuGroup[] | undefined,
  predicate: (group: FilterMenuGroup) => boolean
): FilterFacetGroup {
  const group = groups?.find(predicate);
  if (!group || group.kind === "range") {
    throw new Error("Expected a facet group");
  }
  return group;
}

function currentView(facets: SessionFacetFilters): SessionsListViewState {
  return {
    sortBy: null,
    sortDir: "desc",
    grouping: EMPTY_TABLE_GROUPING,
    facets,
    dateRange: DEFAULT_DATE_RANGE,
    visibleColumnIds: new Set(),
    page: 4,
    scopeUserId: "user-9",
  };
}

function applyPatch(
  patch: SessionsListViewPatch | undefined,
  facets: SessionFacetFilters
) {
  if (!patch) {
    throw new Error("updateView was not called");
  }
  return typeof patch === "function" ? patch(currentView(facets)) : patch;
}

describe("useSessionsListFilterModel", () => {
  it("client-side: offers Status and Owner groups and reports nothing narrowing", () => {
    const model = run();

    expect(groupIds(model.filterViewModel.facetGroups)).toEqual([
      "status",
      "owner",
    ]);
    expect(model.activeFiltersViewModel).toBe(model.filterViewModel);
    expect(model.filtersActive).toBe(false);
    expect(model.listNarrowed).toBe(false);
  });

  it("client-side: a status toggle adds the value and resets the page", () => {
    const updateView = vi.fn();
    const model = run({ updateView });
    const status = facetGroup(
      model.filterViewModel.facetGroups,
      (group) => group.id === "status"
    );

    status.onToggle(SESSION_STATUS.ACTIVE);

    const next = applyPatch(
      updateView.mock.calls[0]?.[0],
      DEFAULT_SESSION_FACET_FILTERS
    );
    expect(next.page).toBe(0);
    expect(next.facets?.statuses).toEqual([SESSION_STATUS.ACTIVE]);
  });

  it("client-side: an owner toggle writes userIds", () => {
    const updateView = vi.fn();
    const model = run({ updateView });
    const owner = facetGroup(
      model.filterViewModel.facetGroups,
      (group) => group.id === "owner"
    );

    owner.onToggle("user-1");

    const next = applyPatch(
      updateView.mock.calls[0]?.[0],
      DEFAULT_SESSION_FACET_FILTERS
    );
    expect(next.facets?.userIds).toEqual(["user-1"]);
  });

  it("client-side: rows narrowed away by the default window offer all time", () => {
    const model = run({ dateRange: NOT_ALL_TIME, sorted: [] });

    expect(model.showAllTimeOffered).toBe(true);
    expect(model.listNarrowed).toBe(true);
  });

  it("client-side: a non-default All time window is an active filter and never offers all time", () => {
    const model = run({ dateRange: DateRange.AllTime, sorted: [] });

    expect(model.showAllTimeOffered).toBe(false);
    expect(model.filtersActive).toBe(true);
    expect(model.listNarrowed).toBe(true);
  });

  it("an empty population is not narrowed", () => {
    const model = run({ rows: [], sorted: [] });

    expect(model.showAllTimeOffered).toBe(false);
    expect(model.listNarrowed).toBe(false);
  });

  it("a search term folds a search chip and its removal clears the search", () => {
    const updateView = vi.fn();
    const model = run({ searchTerm: "deploy", updateView });
    const groups = model.filterViewModel.facetGroups ?? [];
    const search = facetGroup(
      groups,
      (group) => !["status", "owner"].includes(group.id)
    );

    expect(model.filtersActive).toBe(true);
    expect(search.options.map((option) => option.label)).toEqual(["deploy"]);
    search.onToggle("deploy");
    expect(updateView).toHaveBeenCalledWith({ page: 0, search: "" });
  });

  it("an owner scope folds into the Owner group and removing it clears the scope", () => {
    const updateView = vi.fn();
    const model = run({ scopeUserId: "user-9", updateView });
    const owner = facetGroup(
      model.filterViewModel.facetGroups,
      (group) => group.id === "owner"
    );

    expect(model.filtersActive).toBe(true);
    expect(owner.selectedValues).toContain("user-9");
    owner.onToggle("user-9");
    const next = applyPatch(updateView.mock.calls[0]?.[0], {
      ...DEFAULT_SESSION_FACET_FILTERS,
      userIds: ["user-9", "user-2"],
    });
    expect(next).toEqual({
      facets: { ...DEFAULT_SESSION_FACET_FILTERS, userIds: ["user-2"] },
      page: 0,
      scopeUserId: null,
    });
  });

  it("server-driven: uses the canonical facet groups for both the popover and the chip row", () => {
    const model = run({ isServerDriven: true });

    expect(groupIds(model.filterViewModel.facetGroups)).toContain("status");
    expect(model.filterViewModel.facetGroups?.length).toBeGreaterThan(2);
    expect(model.activeFiltersViewModel).not.toBe(model.filterViewModel);
    expect(groupIds(model.activeFiltersViewModel.facetGroups)).toEqual(
      groupIds(model.filterViewModel.facetGroups)
    );
  });

  it("server-driven: rows narrowed to nothing do not count without the outside-window probe", () => {
    const model = run({
      isServerDriven: true,
      sorted: [],
      dateRange: NOT_ALL_TIME,
    });

    expect(model.showAllTimeOffered).toBe(false);
    expect(model.listNarrowed).toBe(false);
  });

  it("server-driven: the outside-window probe offers all time", () => {
    const model = run({
      isServerDriven: true,
      dateRange: NOT_ALL_TIME,
      hasSessionsOutsideWindow: true,
    });

    expect(model.showAllTimeOffered).toBe(true);
    expect(model.listNarrowed).toBe(true);
  });

  it("server-driven: an active facet blocks the all-time offer", () => {
    const model = run({
      isServerDriven: true,
      dateRange: NOT_ALL_TIME,
      hasSessionsOutsideWindow: true,
      facets: { ...DEFAULT_SESSION_FACET_FILTERS, harnesses: ["codex"] },
    });

    expect(model.filtersActive).toBe(true);
    expect(model.showAllTimeOffered).toBe(false);
  });

  it("server-driven: a canonical facet change resets the page", () => {
    const updateView = vi.fn();
    const model = run({ isServerDriven: true, updateView });
    const status = facetGroup(
      model.filterViewModel.facetGroups,
      (group) => group.id === "status"
    );

    status.onToggle(SESSION_STATUS.ERROR);

    const next = applyPatch(
      updateView.mock.calls[0]?.[0],
      DEFAULT_SESSION_FACET_FILTERS
    );
    expect(next.page).toBe(0);
    expect(next.facets?.statuses).toEqual([SESSION_STATUS.ERROR]);
  });

  it("forwards clearAllFilters through the controller", () => {
    const clearAllFilters = vi.fn();
    const model = run({ clearAllFilters });

    model.filterController.clearAllFilters();

    expect(clearAllFilters).toHaveBeenCalledTimes(1);
  });
});
