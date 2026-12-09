import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DateRange } from "../../../shared/lib/format-utils";
import { SESSION_URL_OWNED_WINDOW_PARAMS } from "../../lib/session-custom-date-window";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../lib/session-filter-adapter";
import {
  type SessionsListParamsReplacer,
  useSessionsListUrlWriters,
  useSessionsReplacePage,
} from "../use-sessions-list-url-writers";

const NEXT_FACETS: SessionFacetFilters = {
  ...DEFAULT_SESSION_FACET_FILTERS,
  models: ["opus"],
};
const SCOPE_KEY = "userId";
const SEARCH_PARAM = "search";

function setup(withMarkPageReset = true) {
  const replaceListParams = vi.fn<SessionsListParamsReplacer>();
  const setDateRange = vi.fn<(next: DateRange) => void>();
  const setFacetFilters = vi.fn<(next: SessionFacetFilters) => boolean>(
    () => true
  );
  const markPageReset = withMarkPageReset ? vi.fn<() => void>() : undefined;
  const { result } = renderHook(() =>
    useSessionsListUrlWriters({
      markPageReset,
      replaceListParams,
      setDateRange,
      setFacetFilters,
    })
  );
  return {
    markPageReset,
    replaceListParams,
    setDateRange,
    setFacetFilters,
    writers: result.current,
  };
}

function applyExtraParams(
  replaceListParams: ReturnType<typeof setup>["replaceListParams"]
): URLSearchParams {
  const params = new URLSearchParams("from=2026-01-01&to=2026-01-02&keep=1");
  const writeExtra = replaceListParams.mock.calls[0]?.[2];
  writeExtra?.(params);
  return params;
}

describe("useSessionsReplacePage", () => {
  it("writes the requested page", () => {
    const replaceListParams = vi.fn<SessionsListParamsReplacer>();
    const { result } = renderHook(() =>
      useSessionsReplacePage(replaceListParams)
    );
    result.current(4);
    expect(replaceListParams).toHaveBeenCalledWith(4);
  });
});

describe("useSessionsListUrlWriters", () => {
  it("handleFiltersChange marks the reset, sets facets, and writes page 0 once", () => {
    const { markPageReset, replaceListParams, setFacetFilters, writers } =
      setup();
    writers.handleFiltersChange(NEXT_FACETS);
    expect(markPageReset).toHaveBeenCalledTimes(1);
    expect(setFacetFilters).toHaveBeenCalledWith(NEXT_FACETS);
    expect(replaceListParams).toHaveBeenCalledTimes(1);
    expect(replaceListParams).toHaveBeenCalledWith(0);
  });

  it("handleFiltersChange that changes nothing keeps the page", () => {
    const { markPageReset, replaceListParams, setFacetFilters, writers } =
      setup();
    setFacetFilters.mockReturnValue(false);
    writers.handleFiltersChange(NEXT_FACETS);
    expect(markPageReset).not.toHaveBeenCalled();
    expect(replaceListParams).not.toHaveBeenCalled();
  });

  it("works without the optional markPageReset", () => {
    const { replaceListParams, writers } = setup(false);
    writers.handleFiltersChange(NEXT_FACETS);
    expect(replaceListParams).toHaveBeenCalledWith(0);
  });

  it("handleDateRangeChange sets the preset and strips every window param in the same write", () => {
    const { markPageReset, replaceListParams, setDateRange, writers } = setup();
    writers.handleDateRangeChange(DateRange.Last30Days);
    expect(markPageReset).toHaveBeenCalledTimes(1);
    expect(setDateRange).toHaveBeenCalledWith(DateRange.Last30Days);
    expect(replaceListParams).toHaveBeenCalledTimes(1);
    expect(replaceListParams).toHaveBeenCalledWith(
      0,
      SESSION_URL_OWNED_WINDOW_PARAMS
    );
  });

  it("handleScopeChange with no window move and no search clears only the host keys", () => {
    const { replaceListParams, setDateRange, setFacetFilters, writers } =
      setup();
    writers.handleScopeChange({
      clearParamKeys: [SCOPE_KEY],
      clearWindow: false,
      dateRange: null,
      facets: NEXT_FACETS,
    });
    expect(setFacetFilters).toHaveBeenCalledWith(NEXT_FACETS, [SCOPE_KEY]);
    expect(setDateRange).not.toHaveBeenCalled();
    expect(replaceListParams).toHaveBeenCalledTimes(1);
    expect(replaceListParams).toHaveBeenCalledWith(0, [SCOPE_KEY], undefined);
  });

  it("handleScopeChange with clearWindow strips the window params without setting a range", () => {
    const { replaceListParams, setDateRange, writers } = setup();
    writers.handleScopeChange({
      clearParamKeys: [],
      clearWindow: true,
      dateRange: null,
      facets: NEXT_FACETS,
    });
    expect(setDateRange).not.toHaveBeenCalled();
    expect(replaceListParams).toHaveBeenCalledWith(
      0,
      [...SESSION_URL_OWNED_WINDOW_PARAMS],
      undefined
    );
  });

  it("handleScopeChange with a date range sets it and strips the window params", () => {
    const { replaceListParams, setDateRange, writers } = setup();
    writers.handleScopeChange({
      clearParamKeys: [SCOPE_KEY],
      clearWindow: false,
      dateRange: DateRange.Last7Days,
      facets: NEXT_FACETS,
    });
    expect(setDateRange).toHaveBeenCalledWith(DateRange.Last7Days);
    expect(replaceListParams).toHaveBeenCalledWith(
      0,
      [SCOPE_KEY, ...SESSION_URL_OWNED_WINDOW_PARAMS],
      undefined
    );
  });

  it("handleScopeChange with a non-empty search sets the term in the same write", () => {
    const { replaceListParams, writers } = setup();
    writers.handleScopeChange({
      clearParamKeys: [],
      clearWindow: false,
      dateRange: null,
      facets: NEXT_FACETS,
      search: { param: SEARCH_PARAM, value: "fix bug" },
    });
    expect(replaceListParams).toHaveBeenCalledTimes(1);
    expect(replaceListParams.mock.calls[0]?.[1]).toEqual([]);
    const params = applyExtraParams(replaceListParams);
    expect(params.get(SEARCH_PARAM)).toBe("fix bug");
  });

  it("handleScopeChange with an empty search clears the search param and writes no term", () => {
    const { replaceListParams, writers } = setup();
    writers.handleScopeChange({
      clearParamKeys: [SCOPE_KEY],
      clearWindow: false,
      dateRange: null,
      facets: NEXT_FACETS,
      search: { param: SEARCH_PARAM, value: "" },
    });
    expect(replaceListParams).toHaveBeenCalledWith(
      0,
      [SCOPE_KEY, SEARCH_PARAM],
      undefined
    );
  });

  it("setPage-style replacePage writes the page", () => {
    const { replaceListParams, writers } = setup();
    writers.replacePage(2);
    expect(replaceListParams).toHaveBeenCalledWith(2);
  });
});
