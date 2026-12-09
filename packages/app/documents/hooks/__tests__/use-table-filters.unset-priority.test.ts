import { Priority } from "@repo/api/src/types/common";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const mockFlagEnabled = vi.fn();

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: (key: string) => mockFlagEnabled(key),
  useFeatureFlagGateOptional: () => ({
    enabled: false,
    isReady: true,
    isResolved: true,
  }),
}));

import { useTableFilters } from "../use-table-filters";
import { makeFilterItem } from "./table-filter-fixtures";

const UNSET_ROW = makeFilterItem("unset", { priority: null });
const HIGH_ROW = makeFilterItem("high", { priority: Priority.High });
const MEDIUM_ROW = makeFilterItem("medium", { priority: Priority.Medium });
const ITEMS = [UNSET_ROW, HIGH_ROW, MEDIUM_ROW];

beforeEach(() => {
  mockFlagEnabled.mockReset();
  mockFlagEnabled.mockReturnValue(true);
});

function idsAfterSelecting(selected: readonly string[]): string[] {
  const { result } = renderHook(() => useTableFilters({ items: ITEMS }));
  for (const value of selected) {
    act(() => {
      result.current.togglePriority(
        value as Parameters<typeof result.current.togglePriority>[0]
      );
    });
  }
  return result.current.applyFilters(ITEMS).map((item) => item.data.id);
}

describe("priority facet — the unset value", () => {
  test("selecting it keeps ONLY the rows with no priority", () => {
    expect(idsAfterSelecting([PRIORITY_UNSET_VALUE])).toEqual(["unset"]);
  });

  test("selecting a real priority excludes the unset row", () => {
    expect(idsAfterSelecting([Priority.High])).toEqual(["high"]);
  });

  test("selecting both keeps the unset row and that priority, nothing else", () => {
    expect(
      idsAfterSelecting([PRIORITY_UNSET_VALUE, Priority.High]).sort()
    ).toEqual(["high", "unset"]);
  });

  test("no priority filter at all keeps every row, unset included", () => {
    expect(idsAfterSelecting([]).sort()).toEqual(["high", "medium", "unset"]);
  });
});

describe("priority facet — counts", () => {
  test("the unset rows are counted under the unset value, not dropped", () => {
    const { result } = renderHook(() => useTableFilters({ items: ITEMS }));

    expect(Object.fromEntries(result.current.priorityCounts)).toEqual({
      [PRIORITY_UNSET_VALUE]: 1,
      [Priority.High]: 1,
      [Priority.Medium]: 1,
    });
  });
});

describe("priority facet — a persisted unset selection outlives the flag", () => {
  test("a real priority selection survives the flag going off", () => {
    mockFlagEnabled.mockReturnValue(true);
    const { result, rerender } = renderHook(() =>
      useTableFilters({ items: ITEMS })
    );
    act(() => {
      result.current.togglePriority(Priority.High);
    });

    mockFlagEnabled.mockReturnValue(false);
    rerender();

    expect(result.current.filters.priorities).toEqual([Priority.High]);
    expect(
      result.current.applyFilters(ITEMS).map((item) => item.data.id)
    ).toEqual(["high"]);
  });
});
