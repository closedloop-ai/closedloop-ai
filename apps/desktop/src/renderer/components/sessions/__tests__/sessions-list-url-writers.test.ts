import { SESSION_URL_OWNED_WINDOW_PARAMS } from "@repo/app/agents/lib/session-custom-date-window";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSessionsListUrlWriters } from "../use-sessions-list-url-writers";

const SEARCH_PARAM = "search";

function renderWriters() {
  const replaceListParams = vi.fn();
  const { result } = renderHook(() =>
    useSessionsListUrlWriters({
      replaceListParams,
      searchParam: SEARCH_PARAM,
      setDateRange: vi.fn(),
      setFacetFilters: vi.fn(() => true),
      setSort: vi.fn(),
    })
  );
  return { replaceListParams, writers: result.current };
}

function writeOf(replaceListParams: ReturnType<typeof vi.fn>): {
  callCount: number;
  clearedKeys: string[];
} {
  return {
    callCount: replaceListParams.mock.calls.length,
    clearedKeys: [...(replaceListParams.mock.calls[0]?.[1] ?? [])],
  };
}

describe("useSessionsListUrlWriters.handleScopeChange (ISS-9107)", () => {
  it("clears nothing on a scope change that moved neither the preset nor the term", () => {
    const { replaceListParams, writers } = renderWriters();

    writers.handleScopeChange({
      search: null,
      dateRange: null,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    const { callCount, clearedKeys } = writeOf(replaceListParams);
    expect(callCount).toBe(1);
    expect(clearedKeys).toEqual([]);
  });

  it("strips the window params when a preset is picked, window or not", () => {
    const { replaceListParams, writers } = renderWriters();

    writers.handleScopeChange({
      search: null,
      dateRange: "30d",
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    const { callCount, clearedKeys } = writeOf(replaceListParams);
    expect(callCount).toBe(1);
    expect(clearedKeys).toEqual(
      expect.arrayContaining([...SESSION_URL_OWNED_WINDOW_PARAMS])
    );
  });

  it("carries the search strip in a single write", () => {
    const { replaceListParams, writers } = renderWriters();

    writers.handleScopeChange({
      search: "",
      dateRange: null,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });

    const { callCount, clearedKeys } = writeOf(replaceListParams);
    expect(callCount).toBe(1);
    expect(clearedKeys).toEqual(expect.arrayContaining([SEARCH_PARAM]));
  });
});
