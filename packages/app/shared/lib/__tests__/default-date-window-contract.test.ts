import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSessionsListViewActions } from "../../../agents/components/sessions/use-sessions-list-view-actions";
import { useSessionsViewState } from "../../../agents/hooks/use-sessions-view-state";
import { DEFAULT_SESSION_FACET_FILTERS } from "../../../agents/lib/session-filter-adapter";
import { buildSessionSummaryUsageFilters } from "../../../agents/lib/session-usage-filters";
import { useSharedDateRange } from "../../hooks/use-shared-date-range";
import { sharedWindowRecordKey } from "../../remembered-view/testing/shared-window-record-key";
import {
  DateRange,
  DEFAULT_DATE_RANGE,
  getStableDateWindowForRange,
  parseDateRange,
} from "../format-utils";

const NOW = new Date("2026-11-05T15:30:00.000Z");
const DAY_MS = 86_400_000;
const UNKNOWN_WINDOWS = ["14d", "last30", "", "ALL"];

afterEach(() => {
  localStorage.clear();
});

describe("the Sessions default date window (PLN-2230 D16)", () => {
  it("is the last 7 days", () => {
    expect(DEFAULT_DATE_RANGE).toBe(DateRange.Last7Days);
  });

  it("parses an absent, legacy or invalid dateRange to the last 7 days", () => {
    expect(parseDateRange(null)).toBe(DateRange.Last7Days);
    for (const value of UNKNOWN_WINDOWS) {
      expect(parseDateRange(value)).toBe(DateRange.Last7Days);
    }
  });

  it("opens the web Sessions view state on 7 days, fresh or from an unknown stored window", () => {
    const fresh = renderHook(() => useSessionsViewState("sessions:d16-web"));
    expect(fresh.result.current.dateRange).toBe(DateRange.Last7Days);

    localStorage.setItem(
      "sessions:saved-view:sessions:d16-known",
      JSON.stringify({
        sortKey: null,
        sortDir: "desc",
        dateRange: DateRange.Last30Days,
      })
    );
    const known = renderHook(() => useSessionsViewState("sessions:d16-known"));
    expect(known.result.current.dateRange).toBe(DateRange.Last30Days);

    localStorage.setItem(
      "sessions:saved-view:sessions:d16-legacy",
      JSON.stringify({ sortKey: null, sortDir: "desc", dateRange: "14d" })
    );
    const legacy = renderHook(() =>
      useSessionsViewState("sessions:d16-legacy")
    );
    expect(legacy.result.current.dateRange).toBe(DateRange.Last7Days);
  });

  it("opens the Desktop Sessions window on 7 days, fresh or from an unknown stored window", () => {
    const fresh = renderHook(() => useSharedDateRange("desktop"));
    expect(fresh.result.current.dateRange).toBe(DateRange.Last7Days);

    localStorage.setItem(
      sharedWindowRecordKey("desktop"),
      JSON.stringify({ dateRange: DateRange.Last30Days })
    );
    const known = renderHook(() => useSharedDateRange("desktop"));
    expect(known.result.current.dateRange).toBe(DateRange.Last30Days);

    localStorage.setItem(
      sharedWindowRecordKey("desktop"),
      JSON.stringify({ dateRange: "14d" })
    );
    const legacy = renderHook(() => useSharedDateRange("desktop"));
    expect(legacy.result.current.dateRange).toBe(DateRange.Last7Days);
  });

  it("resets the window to 7 days when the reader clears every filter", () => {
    const updateView = vi.fn();
    const { result } = renderHook(() =>
      useSessionsListViewActions({
        grouping: EMPTY_TABLE_GROUPING,
        hiddenSummaryCards: undefined,
        onPageSizeChange: undefined,
        onToggleSummaryCard: undefined,
        savedViews: undefined,
        setUncontrolledPageSize: vi.fn(),
        sorts: [],
        updateView,
        view: {
          sortBy: null,
          sortDir: "asc",
          grouping: EMPTY_TABLE_GROUPING,
          facets: DEFAULT_SESSION_FACET_FILTERS,
          dateRange: DateRange.Last90Days,
          visibleColumnIds: new Set(),
          page: 0,
          scopeUserId: null,
          search: "",
        },
      })
    );

    act(() => result.current.clearAllFilters());

    expect(updateView).toHaveBeenCalledWith(
      expect.objectContaining({ dateRange: DateRange.Last7Days })
    );
  });

  it("asks the usage summary for the last 7 days when no window is set", () => {
    const window = getStableDateWindowForRange(
      DEFAULT_DATE_RANGE,
      undefined,
      NOW
    );
    const filters = buildSessionSummaryUsageFilters(window);

    expect(filters.startDate).toBeDefined();
    expect(filters.endDate).toBeDefined();
    const spanDays = Math.round(
      (Date.parse(filters.endDate ?? "") -
        Date.parse(filters.startDate ?? "")) /
        DAY_MS
    );
    expect(spanDays).toBe(7);
  });
});
