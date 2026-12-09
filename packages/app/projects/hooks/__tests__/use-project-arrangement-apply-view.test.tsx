import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DateRange,
  DEFAULT_DATE_RANGE,
} from "../../../shared/lib/format-utils";
import { OWN_RECORD_KEY_SUFFIX } from "../../../shared/remembered-view/remembered-view-record-key";
import { PROJECT_SUMMARY_COLUMN_IDS } from "../../lib/project-summary-columns";
import { PROJECT_SUMMARY_SORT_COLUMNS } from "../../lib/project-summary-view";
import { projectsRememberedViewHost } from "../../lib/projects-remembered-view";
import { useProjectArrangement } from "../use-project-arrangement";

const [HIDDEN_COLUMN] = PROJECT_SUMMARY_COLUMN_IDS;
const LAST_90_DAYS: string = DateRange.Last90Days;
const [SORT_COLUMN] = PROJECT_SUMMARY_SORT_COLUMNS;

function wrapper({ children }: { children: ReactNode }) {
  const navigation = createMemoryNavigation({ orgSlug: "test-org" });
  return (
    <NavigationProvider adapter={navigation.adapter}>
      {children}
    </NavigationProvider>
  );
}

function recordWrites(setItem: { mock: { calls: unknown[][] } }) {
  return setItem.mock.calls.filter(
    ([key]) => typeof key === "string" && key.endsWith(OWN_RECORD_KEY_SUFFIX)
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("applying a Projects named view", () => {
  it("restores its columns, sort and active view in one record write", async () => {
    const { result } = renderHook(
      () =>
        useProjectArrangement({
          rememberedView: projectsRememberedViewHost("team-1", false),
          ownerRoster: [],
        }),
      { wrapper }
    );
    await waitFor(() => {
      expect(result.current.isReady).toBe(true);
    });

    act(() => {
      result.current.columns.setVisibleColumnIds(
        new Set(PROJECT_SUMMARY_COLUMN_IDS.filter((id) => id !== HIDDEN_COLUMN))
      );
      result.current.applySort(SORT_COLUMN, "desc");
    });
    act(() => {
      result.current.savedViews.saveCurrentView("Mine");
    });
    const [saved] = result.current.savedViews.views;
    act(() => {
      result.current.columns.setVisibleColumnIds(
        new Set(PROJECT_SUMMARY_COLUMN_IDS)
      );
      result.current.clearSort();
    });
    expect(result.current.columns.visibleColumnIds.has(HIDDEN_COLUMN)).toBe(
      true
    );

    const setItem = vi.spyOn(localStorage, "setItem");
    act(() => {
      result.current.savedViews.applyView(saved.id);
    });

    expect(recordWrites(setItem)).toHaveLength(1);
    expect(result.current.columns.visibleColumnIds.has(HIDDEN_COLUMN)).toBe(
      false
    );
    expect(result.current.sortActive).toBe(true);
    expect(result.current.sortBy).toBe(SORT_COLUMN);
    expect(result.current.sortDir).toBe("desc");
    expect(result.current.savedViews.activeViewId).toBe(saved.id);
  });

  it("captures the Updated window a view was saved on and restores it (ISS-14412)", async () => {
    const setRange = vi.fn();
    const { rerender, result } = renderHook(
      ({ range }: { range: string }) =>
        useProjectArrangement({
          dateRange: { range, setRange },
          rememberedView: projectsRememberedViewHost("team-1", false),
          ownerRoster: [],
        }),
      { initialProps: { range: LAST_90_DAYS }, wrapper }
    );
    await waitFor(() => {
      expect(result.current.isReady).toBe(true);
    });

    act(() => {
      result.current.savedViews.saveCurrentView("Quarter");
    });
    const [saved] = result.current.savedViews.views;
    rerender({ range: DEFAULT_DATE_RANGE });
    act(() => {
      result.current.savedViews.applyView(saved.id);
    });

    expect(setRange).toHaveBeenCalledWith(LAST_90_DAYS);
  });
});
