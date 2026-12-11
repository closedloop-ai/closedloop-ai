import { BranchMetricId } from "@repo/api/src/types/branch-metrics";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { DEFAULT_BRANCH_FILTERS } from "../../lib/branch-row";
import {
  type BranchAppliedArrangement,
  DEFAULT_BRANCH_ARRANGEMENT,
} from "../../lib/branch-saved-views";
import { BranchSortDir, BranchSortKey } from "../../lib/branch-sort-group";
import { useBranchViewState } from "../use-branch-view-state";
import {
  BranchesMemoryNavigation,
  useComposedBranchView,
} from "./composed-branch-view";

describe("useBranchViewState", () => {
  afterEach(() => localStorage.clear());

  it("defaults to updated-desc, 7d window, all columns visible", () => {
    const { result } = renderHook(() => useBranchViewState());
    expect(result.current.sortKey).toBe(BranchSortKey.LastActivity);
    expect(result.current.sortDir).toBe(BranchSortDir.Desc);
    expect(result.current.dateRange).toBe("7d");
    expect(result.current.visibleColumns.has("repo")).toBe(true);
    expect(result.current.visibleColumns.has("changes")).toBe(true);
  });

  it("uses the shared 7d default and exact visibility-only schema", () => {
    const { result } = renderHook(() => useBranchViewState(undefined, true));

    expect(result.current.dateRange).toBe("7d");
    expect([...result.current.visibleColumns]).toEqual([
      "owner",
      "priority",
      "collaborators",
      "sessions",
      "changes",
      "status",
      "pr",
      "lastActivity",
      "repo",
      "tags",
      "project",
      "comments",
    ]);
    expect(result.current.visibleColumns.has("checks")).toBe(false);
  });

  it("ISS-12664: hides a summary card across a remount; Reset view brings it back but resetColumns does not", () => {
    const first = renderHook(() => useBranchViewState("cards", true));
    expect(first.result.current.hiddenSummaryCards.size).toBe(0);

    act(() => first.result.current.toggleSummaryCard(BranchMetricId.MergeRate));
    expect([...first.result.current.hiddenSummaryCards]).toEqual([
      BranchMetricId.MergeRate,
    ]);
    first.unmount();

    const second = renderHook(() => useBranchViewState("cards", true));
    expect([...second.result.current.hiddenSummaryCards]).toEqual([
      BranchMetricId.MergeRate,
    ]);

    act(() => second.result.current.resetColumns());
    expect(
      second.result.current.hiddenSummaryCards.has(BranchMetricId.MergeRate)
    ).toBe(true);

    act(() => second.result.current.remembered.store.resetOptionsMenu?.());
    expect(second.result.current.hiddenSummaryCards.size).toBe(0);
  });

  it("sets the time window", () => {
    const { result } = renderHook(() => useBranchViewState());
    act(() => result.current.setDateRange("90d"));
    expect(result.current.dateRange).toBe("90d");
  });

  it("sets the sort key and toggles direction", () => {
    const { result } = renderHook(() => useBranchViewState());
    act(() => result.current.setSort(BranchSortKey.Name));
    expect(result.current.sortKey).toBe(BranchSortKey.Name);
    act(() => result.current.toggleSortDir());
    expect(result.current.sortDir).toBe(BranchSortDir.Asc);
  });

  it("reports whether the view has settled, gated on auth", () => {
    const hydrating = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ isLoaded: false })}
      >
        {children}
      </AuthAdapterProvider>
    );
    const { result: pending } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: hydrating }
    );
    expect(pending.current.isViewReady).toBe(false);

    const loaded = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ userId: "user_alice" })}
      >
        {children}
      </AuthAdapterProvider>
    );
    const { result: ready } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: loaded }
    );
    expect(ready.current.isViewReady).toBe(true);
  });

  it("toggles a column's visibility", () => {
    const { result } = renderHook(() => useBranchViewState());
    expect(result.current.visibleColumns.has("changes")).toBe(true);
    act(() => result.current.toggleColumn("changes"));
    expect(result.current.visibleColumns.has("changes")).toBe(false);
    act(() => result.current.toggleColumn("changes"));
    expect(result.current.visibleColumns.has("changes")).toBe(true);
  });

  it("preserves approved column order through restore and arrangement apply", async () => {
    const userId = "user_approved_order";
    localStorage.setItem(
      `branches:saved-view:branches:web:approved:u:${userId}`,
      JSON.stringify({
        sortKey: BranchSortKey.Name,
        sortDir: BranchSortDir.Asc,
        dateRange: "30d",
        hiddenColumns: ["tags"],
        columnOrder: ["status", "owner", "unknown", "repo"],
        columnWidths: {},
      })
    );
    const loaded = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider adapter={createStaticAuthAdapter({ userId })}>
        {children}
      </AuthAdapterProvider>
    );

    const { result } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: loaded }
    );

    await waitFor(() => expect(result.current.isViewReady).toBe(true));
    expect(result.current.columnOrder).toEqual(["status", "owner", "repo"]);

    act(() =>
      result.current.remembered.applyArrangement({
        sortKey: BranchSortKey.LastActivity,
        sortDir: BranchSortDir.Desc,
        dateRange: "90d",
        hiddenColumns: ["repo"],
        columnOrder: ["sessions", "missing", "status"],
        columnWidths: {},
        grouping: EMPTY_TABLE_GROUPING,
        collapsedGroups: {},
      })
    );

    expect(result.current.columnOrder).toEqual(["sessions", "status"]);
  });
});

describe("useBranchViewState - the persisted round trip (ISS-9447 M4)", () => {
  afterEach(() => localStorage.clear());

  it("keeps unrecognized ids IN STORAGE across a mount", async () => {
    const userId = "user_writeback";
    const storageKey = `branches:saved-view:branches:web:approved:u:${userId}`;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        columnOrder: ["status", "future-column", "owner"],
        columnWidths: { "future-column": 240, status: 120 },
        dateRange: "30d",
        hiddenColumns: ["tags", "future-column"],
        sortDir: BranchSortDir.Asc,
        sortKey: BranchSortKey.Name,
      })
    );
    const loaded = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider adapter={createStaticAuthAdapter({ userId })}>
        {children}
      </AuthAdapterProvider>
    );

    const { result } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: loaded }
    );
    await waitFor(() => expect(result.current.isViewReady).toBe(true));

    const persisted = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    expect(persisted.columnOrder).toEqual(["status", "owner", "future-column"]);
    expect(persisted.hiddenColumns).toEqual(["tags", "future-column"]);
    expect(persisted.columnWidths).toEqual({
      "future-column": 240,
      status: 120,
    });
    expect(result.current.columnOrder).toEqual(["status", "owner"]);
    expect(result.current.visibleColumns.has("tags")).toBe(false);
  });

  it("keeps an unrecognized KEY, and the version envelope, in storage", async () => {
    const userId = "user_carried_keys";
    const storageKey = `branches:saved-view:branches:web:approved:u:${userId}`;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        columnOrder: ["status"],
        dateRange: "30d",
        futureDimension: { mode: "compact" },
        hiddenColumns: ["tags"],
        sortDir: BranchSortDir.Asc,
        sortKey: BranchSortKey.Name,
        viewStateVersions: { columnOrder: 3 },
      })
    );
    const loaded = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider adapter={createStaticAuthAdapter({ userId })}>
        {children}
      </AuthAdapterProvider>
    );

    const { result } = renderHook(
      () => useBranchViewState("branches:web", true),
      { wrapper: loaded }
    );
    await waitFor(() => expect(result.current.isViewReady).toBe(true));
    act(() => result.current.toggleColumn("repo"));

    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      expect(persisted.hiddenColumns).toContain("repo");
      expect(persisted.futureDimension).toEqual({ mode: "compact" });
      expect(persisted.viewStateVersions).toEqual({ columnOrder: 3 });
      expect(persisted.dateRange).toBe("30d");
      expect(persisted.sortKey).toBe(BranchSortKey.Name);
    });
  });

  it("applies a named view's widths and rows-per-page, carrying the rest", async () => {
    const userId = "user_apply_widths";
    const storageKey = `branches:saved-view:branches:web:approved:u:${userId}`;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        columnWidths: { owner: 111 },
        futureDimension: { mode: "compact" },
        hiddenColumns: [],
        sortDir: BranchSortDir.Asc,
        sortKey: BranchSortKey.Name,
        viewStateVersions: { sort: 2 },
      })
    );
    const loaded = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider adapter={createStaticAuthAdapter({ userId })}>
        {children}
      </AuthAdapterProvider>
    );

    const { result } = renderHook(() => useComposedBranchView("branches:web"), {
      wrapper: ({ children }: { children: ReactNode }) =>
        loaded({
          children: (
            <BranchesMemoryNavigation>{children}</BranchesMemoryNavigation>
          ),
        }),
    });
    await waitFor(() => expect(result.current.view.isViewReady).toBe(true));
    expect(result.current.view.columnWidths).toEqual({ owner: 111 });

    act(() =>
      applyNamedView(result.current.server, {
        columnOrder: ["status"],
        columnWidths: { status: 240, "not-a-column": 300 },
        dateRange: "90d",
        grouping: EMPTY_TABLE_GROUPING,
        collapsedGroups: {},
        hiddenColumns: [],
        pageSize: 100,
        sortDir: BranchSortDir.Desc,
        sortKey: BranchSortKey.LastActivity,
      })
    );

    expect(result.current.view.columnWidths).toEqual({ status: 240 });
    expect(result.current.server.pageSize).toBe(100);
    await waitFor(() => {
      const persisted = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      expect(persisted.columnWidths).toEqual({ status: 240 });
      expect(persisted.futureDimension).toEqual({ mode: "compact" });
      expect(persisted.viewStateVersions).toEqual({ sort: 2 });
      expect(persisted.pageSize).toBe(DEFAULT_TABLE_PAGE_SIZE);
    });
  });

  it("leaves rows-per-page alone for a view that captured none, and restores it for the default arrangement", () => {
    const { result } = renderHook(() => useComposedBranchView("old-view"), {
      wrapper: BranchesMemoryNavigation,
    });
    act(() => result.current.server.setPageSize(100));
    expect(result.current.server.pageSize).toBe(100);

    act(() =>
      applyNamedView(result.current.server, {
        columnOrder: [],
        columnWidths: {},
        dateRange: "90d",
        grouping: EMPTY_TABLE_GROUPING,
        collapsedGroups: {},
        hiddenColumns: [],
        sortDir: BranchSortDir.Asc,
        sortKey: BranchSortKey.Name,
      })
    );

    expect(result.current.view.sortKey).toBe(BranchSortKey.Name);
    expect(result.current.server.pageSize).toBe(100);

    act(() =>
      applyNamedView(result.current.server, DEFAULT_BRANCH_ARRANGEMENT)
    );
    expect(result.current.server.pageSize).toBe(DEFAULT_TABLE_PAGE_SIZE);
  });
});

function applyNamedView(
  server: ReturnType<typeof useComposedBranchView>["server"],
  arrangement: BranchAppliedArrangement
): void {
  server.applyArrangement(arrangement);
  server.handleFiltersChange(DEFAULT_BRANCH_FILTERS, arrangement.pageSize);
}
