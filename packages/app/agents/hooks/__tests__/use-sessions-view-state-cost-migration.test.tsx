import { SESSIONS_SAVED_VIEW_VERSION } from "@repo/app/agents/lib/sessions-saved-view-migration";
import { SESSIONS_COST_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { ViewStateAxis } from "@repo/app/shared/lib/view-state-axes";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { SessionSortDir } from "../../lib/session-sort-group";
import { useSessionsViewState } from "../use-sessions-view-state";

const PERSIST_KEY = "sessions:test";
const STORAGE_KEY = `sessions:saved-view:${PERSIST_KEY}:u:user_test`;
const COST_LATE_ORDER = [
  "owner",
  "status",
  "repo",
  "branches",
  "pr",
  SESSIONS_COST_COLUMN_ID,
  "started",
];

function seedSavedView(columnOrder: readonly string[], version?: number) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      sortKey: null,
      sortDir: SessionSortDir.Desc,
      hiddenColumns: [],
      columnOrder,
      dateRange: "30d",
      ...(version === undefined
        ? {}
        : { viewStateVersions: { [ViewStateAxis.ColumnOrder]: version } }),
    })
  );
}

function readSavedView(): {
  columnOrder?: string[];
  hiddenColumns?: string[];
  dateRange?: string;
  sortDir?: string;
  viewStateVersions?: Record<string, number>;
} {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
}

function withProviders({ children }: { children: ReactNode }) {
  return <AppCoreStoryProviders>{children}</AppCoreStoryProviders>;
}

afterEach(() => {
  localStorage.clear();
});

describe("useSessionsViewState Cost relocation (ISS-4890)", () => {
  it("relocates Cost in front of the fold and leaves the rest of the arrangement alone", async () => {
    seedSavedView(COST_LATE_ORDER);

    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: withProviders,
    });

    await waitFor(() =>
      expect(result.current.columnOrder).toEqual([
        "owner",
        SESSIONS_COST_COLUMN_ID,
        "status",
        "repo",
        "branches",
        "pr",
        "started",
      ])
    );
  });

  it("touches only the column order — sort, hidden columns, and the window survive", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Asc,
        hiddenColumns: ["merge"],
        columnOrder: COST_LATE_ORDER,
        dateRange: "90d",
      })
    );

    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: withProviders,
    });

    await waitFor(() =>
      expect(result.current.columnOrder.indexOf(SESSIONS_COST_COLUMN_ID)).toBe(
        1
      )
    );
    expect(result.current.sortDir).toBe(SessionSortDir.Asc);
    expect(result.current.dateRange).toBe("90d");
    expect(result.current.visibleColumns.has("merge")).toBe(false);
  });

  it("persists the migrated order AND its version, so the next load is a no-op", async () => {
    seedSavedView(COST_LATE_ORDER);

    renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: withProviders,
    });

    await waitFor(() =>
      expect(
        readSavedView().viewStateVersions?.[ViewStateAxis.ColumnOrder]
      ).toBe(SESSIONS_SAVED_VIEW_VERSION)
    );
    expect(readSavedView().columnOrder?.indexOf(SESSIONS_COST_COLUMN_ID)).toBe(
      1
    );
  });

  it("does not fight a user who deliberately moved Cost back after migrating", async () => {
    const userChoice = [
      "owner",
      "status",
      "repo",
      "pr",
      SESSIONS_COST_COLUMN_ID,
    ];
    seedSavedView(userChoice, SESSIONS_SAVED_VIEW_VERSION);

    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: withProviders,
    });

    await waitFor(() => expect(result.current.columnOrder).toEqual(userChoice));
  });
});
