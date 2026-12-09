import type { SessionsListParamsReplacer } from "@repo/app/agents/hooks/use-sessions-list-url-writers";
import { SESSION_URL_OWNED_WINDOW_PARAMS } from "@repo/app/agents/lib/session-custom-date-window";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSessionsListUrlWriters } from "../use-sessions-list-url-writers";

const SELECTED_USER_PARAM = "userId";
const OWNED_PROJECT_IDS = ["project-1"];

function renderWriters({
  facetFilters = DEFAULT_SESSION_FACET_FILTERS,
  projectFacetEnabled = true,
}: {
  facetFilters?: SessionFacetFilters;
  projectFacetEnabled?: boolean;
} = {}) {
  const markPageReset = vi.fn();
  const replaceListParams = vi.fn<SessionsListParamsReplacer>();
  const setFacetFilters = vi.fn<
    (next: SessionFacetFilters, clearedParamKeys?: readonly string[]) => boolean
  >(() => true);
  const { result } = renderHook(() =>
    useSessionsListUrlWriters({
      facetFilters,
      markPageReset,
      projectFacetEnabled,
      replaceListParams,
      selectedUserParam: SELECTED_USER_PARAM,
      setDateRange: vi.fn(),
      setFacetFilters,
    })
  );
  const writeOf = () => {
    const call = replaceListParams.mock.calls[0];
    return {
      callCount: replaceListParams.mock.calls.length,
      clearedKeys: [...(call?.[1] ?? [])],
      facets: setFacetFilters.mock.calls[0]?.[0],
      pageIndex: call?.[0],
    };
  };
  return { markPageReset, writeOf, writers: result.current };
}

describe("useSessionsListUrlWriters (web)", () => {
  it("clears the owner scope and the window in the one write that resets the facets", () => {
    const { markPageReset, writeOf, writers } = renderWriters();

    writers.handleClearFilters();

    const write = writeOf();
    expect(write.callCount).toBe(1);
    expect(write.clearedKeys).toEqual([
      SELECTED_USER_PARAM,
      ...SESSION_URL_OWNED_WINDOW_PARAMS,
    ]);
    expect(write.facets).toBe(DEFAULT_SESSION_FACET_FILTERS);
    expect(write.pageIndex).toBe(0);
    expect(markPageReset).toHaveBeenCalledTimes(1);
  });

  it("removes the selected user without stripping the window the reader arrived with", () => {
    const { writeOf, writers } = renderWriters();
    const nextFilters: SessionFacetFilters = {
      ...DEFAULT_SESSION_FACET_FILTERS,
      statuses: ["active"],
    };

    writers.handleRemoveSelectedUser(nextFilters);

    const write = writeOf();
    expect(write.callCount).toBe(1);
    expect(write.clearedKeys).toEqual([SELECTED_USER_PARAM]);
    expect(write.facets).toBe(nextFilters);
    expect(write.pageIndex).toBe(0);
  });

  it("strips nothing when a scope change moved only the facets", () => {
    const { writeOf, writers } = renderWriters();

    writers.handleScopeChange({
      clearScopeUser: false,
      dateRange: null,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    const write = writeOf();
    expect(write.callCount).toBe(1);
    expect(write.clearedKeys).toEqual([]);
  });

  it("strips the owner scope and the window together when both axes moved", () => {
    const { writeOf, writers } = renderWriters();

    writers.handleScopeChange({
      clearScopeUser: true,
      dateRange: DEFAULT_DATE_RANGE,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    const write = writeOf();
    expect(write.callCount).toBe(1);
    expect(write.clearedKeys).toEqual([
      SELECTED_USER_PARAM,
      ...SESSION_URL_OWNED_WINDOW_PARAMS,
    ]);
  });

  it("re-asserts a project facet the gate emptied, not one the reader cleared", () => {
    const owned: SessionFacetFilters = {
      ...DEFAULT_SESSION_FACET_FILTERS,
      projectIds: OWNED_PROJECT_IDS,
    };
    const gatedOff = renderWriters({
      facetFilters: owned,
      projectFacetEnabled: false,
    });

    gatedOff.writers.handleScopeChange({
      clearScopeUser: false,
      dateRange: null,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    expect(gatedOff.writeOf().facets?.projectIds).toEqual(OWNED_PROJECT_IDS);

    const gatedOn = renderWriters({
      facetFilters: owned,
      projectFacetEnabled: true,
    });

    gatedOn.writers.handleScopeChange({
      clearScopeUser: false,
      dateRange: null,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    expect(gatedOn.writeOf().facets?.projectIds).toEqual([]);
  });

  it("strips the window in the same write as the page reset on a preset change", () => {
    const { markPageReset, writeOf, writers } = renderWriters();

    writers.handleDateRangeChange(DEFAULT_DATE_RANGE);

    const write = writeOf();
    expect(write.callCount).toBe(1);
    expect(write.clearedKeys).toEqual([...SESSION_URL_OWNED_WINDOW_PARAMS]);
    expect(write.pageIndex).toBe(0);
    expect(markPageReset).toHaveBeenCalledTimes(1);
  });
});
