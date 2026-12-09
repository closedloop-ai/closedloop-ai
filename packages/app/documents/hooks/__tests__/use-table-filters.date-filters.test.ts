import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  DateFilterField,
  DatePreset,
  useTableFilters,
} from "../use-table-filters";
import { makeFilterItem } from "./table-filter-fixtures";

describe("useTableFilters — custom date ranges", () => {
  test("uses updatedAt for an updated custom range", () => {
    const inside = makeFilterItem("inside", {
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      updatedAt: new Date("2025-01-15T00:00:00.000Z"),
    });
    const outside = makeFilterItem("outside", {
      createdAt: new Date("2025-01-15T00:00:00.000Z"),
      updatedAt: new Date("2024-01-01T00:00:00.000Z"),
    });
    const { result } = renderHook(() =>
      useTableFilters({ items: [inside, outside] })
    );

    act(() => {
      result.current.toggleHideCompletedItems();
      result.current.setDateFilter({
        field: DateFilterField.UpdatedAt,
        preset: DatePreset.Custom,
        startDate: new Date("2025-01-01T00:00:00.000Z"),
        endDate: new Date("2025-01-31T23:59:59.999Z"),
      });
    });

    expect(result.current.isCustomRangeValid).toBe(true);
    expect(result.current.applyFilters([inside, outside])).toEqual([inside]);
    expect(result.current.activeChips).toContainEqual({
      category: "date",
      label: "Updated: Custom range",
    });
  });

  test.each([
    { startDate: undefined, endDate: undefined },
    {
      startDate: new Date("2025-02-01T00:00:00.000Z"),
      endDate: new Date("2025-01-01T00:00:00.000Z"),
    },
  ])("pins an invalid custom range as non-filtering", (range) => {
    const item = makeFilterItem("kept");
    const { result } = renderHook(() => useTableFilters({ items: [item] }));

    act(() => {
      result.current.toggleHideCompletedItems();
      result.current.setDateFilter({
        field: DateFilterField.CreatedAt,
        preset: DatePreset.Custom,
        ...range,
      });
    });

    expect(result.current.isCustomRangeValid).toBe(false);
    expect(result.current.applyFilters([item])).toEqual([item]);
    expect(result.current.activeChips).toContainEqual({
      category: "date",
      label: "Created: Custom range",
    });
  });
});

describe("useTableFilters — date presets", () => {
  const NOW = new Date("2026-05-15T12:00:00.000Z");
  const DAY_MS = 24 * 60 * 60 * 1000;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    [DatePreset.Last24h, 49],
    [DatePreset.Last7d, 8 * 24],
    [DatePreset.Last30d, 31 * 24],
    [DatePreset.Last3m, 120 * 24],
  ])("applies %s against the selected timestamp", (preset, oldHours) => {
    const now = Date.now();
    const recent = makeFilterItem("recent", {
      createdAt: new Date(now - 60 * 60 * 1000),
      updatedAt: new Date(now - 60 * 60 * 1000),
    });
    const old = makeFilterItem("old", {
      createdAt: new Date(now - oldHours * 60 * 60 * 1000),
      updatedAt: new Date(now - oldHours * 60 * 60 * 1000),
    });
    const { result } = renderHook(() =>
      useTableFilters({ items: [recent, old] })
    );

    act(() => {
      result.current.toggleHideCompletedItems();
      result.current.setDateFilter({
        field: DateFilterField.CreatedAt,
        preset,
      });
    });

    expect(result.current.applyFilters([recent, old])).toEqual([recent]);
    expect(result.current.activeChips).toContainEqual({
      category: "date",
      label: `Created: ${
        {
          [DatePreset.Last24h]: "Last 24 hours",
          [DatePreset.Last7d]: "Last 7 days",
          [DatePreset.Last30d]: "Last 30 days",
          [DatePreset.Last3m]: "Last 3 months",
        }[preset]
      }`,
    });
  });

  describe("window edges (UTC)", () => {
    pinZone("UTC");

    test.each([
      [DatePreset.Last24h, DAY_MS],
      [DatePreset.Last7d, 7 * DAY_MS],
      [DatePreset.Last30d, 30 * DAY_MS],
    ])(
      "keeps %s rows on both window edges and drops the ones outside",
      (preset, spanMs) => {
        const atStart = makeFilterItem("at-start", {
          createdAt: new Date(NOW.getTime() - spanMs),
        });
        const beforeStart = makeFilterItem("before-start", {
          createdAt: new Date(NOW.getTime() - spanMs - 1),
        });
        const atEnd = makeFilterItem("at-end", { createdAt: NOW });
        const afterEnd = makeFilterItem("after-end", {
          createdAt: new Date(NOW.getTime() + 1),
        });
        const items = [atStart, beforeStart, atEnd, afterEnd];

        const result = renderWithDatePreset(items, preset);

        expect(result.current.applyFilters(items)).toEqual([atStart, atEnd]);
      }
    );
  });

  describe("Last3m month-end overflow", () => {
    pinZone("UTC");

    beforeEach(() => {
      vi.setSystemTime(new Date("2026-05-31T12:00:00.000Z"));
    });

    test("ends the window at the overflowed date, not 90 days back", () => {
      const included = makeFilterItem("inside-89-day-window", {
        createdAt: new Date("2026-03-04T00:00:00.000Z"),
      });
      const excluded = makeFilterItem("inside-90-days-only", {
        createdAt: new Date("2026-03-03T00:00:00.000Z"),
      });
      const items = [included, excluded];

      const result = renderWithDatePreset(items, DatePreset.Last3m);

      expect(result.current.applyFilters(items)).toEqual([included]);
    });
  });

  describe("Last24h across a DST transition (America/Chicago)", () => {
    pinZone("America/Chicago");

    test("spans 23 real hours on the spring-forward day", () => {
      vi.setSystemTime(new Date("2026-03-08T17:00:00.000Z"));
      const atEdge = makeFilterItem("23h-old-window-edge", {
        createdAt: new Date("2026-03-07T18:00:00.000Z"),
      });
      const exactly24hOld = makeFilterItem("24h-old", {
        createdAt: new Date("2026-03-07T17:00:00.000Z"),
      });
      const items = [atEdge, exactly24hOld];

      const result = renderWithDatePreset(items, DatePreset.Last24h);

      expect(result.current.applyFilters(items)).toEqual([atEdge]);
    });

    test("spans 25 real hours on the fall-back day", () => {
      vi.setSystemTime(new Date("2026-11-01T18:00:00.000Z"));
      const atEdge = makeFilterItem("25h-old-window-edge", {
        createdAt: new Date("2026-10-31T17:00:00.000Z"),
      });
      const justOutside = makeFilterItem("just-past-the-edge", {
        createdAt: new Date("2026-10-31T16:59:59.999Z"),
      });
      const items = [atEdge, justOutside];

      const result = renderWithDatePreset(items, DatePreset.Last24h);

      expect(result.current.applyFilters(items)).toEqual([atEdge]);
    });
  });
});

function renderWithDatePreset(items: DocumentRowItem[], preset: DatePreset) {
  const { result } = renderHook(() => useTableFilters({ items }));
  act(() => {
    result.current.toggleHideCompletedItems();
    result.current.setDateFilter({
      field: DateFilterField.CreatedAt,
      preset,
    });
  });
  return result;
}

function pinZone(timeZone: string) {
  const originalTz = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = timeZone;
  });

  afterEach(() => {
    if (originalTz === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = originalTz;
    }
  });
}
