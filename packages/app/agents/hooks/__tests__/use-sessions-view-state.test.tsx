import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { SessionGroupBy } from "../../lib/session-grouping";
import { SessionSortDir, SessionSortKey } from "../../lib/session-sort-group";
import {
  SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  SESSIONS_SAVED_VIEW_VERSION,
} from "../../lib/sessions-saved-view-migration";
import { useSessionsRememberedView } from "../use-sessions-remembered-view";
import { useSessionsViewState } from "../use-sessions-view-state";

afterEach(() => {
  localStorage.clear();
});

describe("useSessionsViewState", () => {
  it("defaults to last-activity (desc), 7d window, and the ISS-5315 default column set", () => {
    const { result } = renderHook(() => useSessionsViewWithGrouping(), {
      wrapper: SessionsRoute,
    });
    expect(result.current.sortKey).toBe(SessionSortKey.LastActivity);
    expect(result.current.sortDir).toBe(SessionSortDir.Desc);
    expect(result.current.dateRange).toBe("7d");
    expect("quality" in result.current).toBe(false);
    expect("setQuality" in result.current).toBe(false);
    expect(result.current.visibleColumns.has("repo")).toBe(true);
    expect(result.current.visibleColumns.has("branches")).toBe(true);
    expect(result.current.visibleColumns.has("branch")).toBe(false);
    expect(result.current.visibleColumns.has("cost")).toBe(true);
    expect(result.current.visibleColumns.has("pr")).toBe(false);
    expect(result.current.visibleColumns.has("merge")).toBe(false);
    expect(result.current.visibleColumns.has("started")).toBe(false);
    expect(result.current.visibleColumns.has("updated")).toBe(false);
    expect(result.current.groupBy).toBe(SessionGroupBy.None);
  });

  it("ISS-6005 + ISS-6065: a pre-migration saved view has every default-hidden column folded to hidden once", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:test",
      JSON.stringify({
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(() => useSessionsViewState("sessions:test"));
    expect(result.current.visibleColumns.has("pr")).toBe(false);
    expect(result.current.visibleColumns.has("merge")).toBe(false);
    expect(result.current.visibleColumns.has("updated")).toBe(false);
    expect(result.current.visibleColumns.has("started")).toBe(false);
    expect(result.current.visibleColumns.has("projects")).toBe(false);
    expect(result.current.visibleColumns.has("issues")).toBe(false);
    expect(result.current.visibleColumns.has("repo")).toBe(true);
  });

  it("ISS-5315: resetColumns restores the default-hidden set, not every column", () => {
    const { result } = renderHook(() => useSessionsViewState());
    act(() => result.current.toggleColumn("pr"));
    expect(result.current.visibleColumns.has("pr")).toBe(true);
    act(() => result.current.resetColumns());
    expect(result.current.visibleColumns.has("pr")).toBe(false);
    expect(result.current.visibleColumns.has("status")).toBe(true);
  });

  it("Reset view restores the columns and keeps the Group-by dimension", () => {
    const { result } = renderHook(() => useSessionsViewWithGrouping(), {
      wrapper: SessionsRoute,
    });
    act(() => result.current.setGroupBy(SessionGroupBy.Harness));
    act(() => result.current.toggleColumn("pr"));
    expect(result.current.groupBy).toBe(SessionGroupBy.Harness);
    expect(result.current.visibleColumns.has("pr")).toBe(true);

    act(() => result.current.rememberedStore.resetOptionsMenu?.());

    expect(result.current.groupBy).toBe(SessionGroupBy.Harness);
    expect(result.current.visibleColumns.has("pr")).toBe(false);
  });

  it("FEA-4217: toggles a summary card off, then back on", () => {
    const { result } = renderHook(() => useSessionsViewState());
    expect(result.current.hiddenSummaryCards.has("cost")).toBe(false);

    act(() => result.current.toggleSummaryCard("cost"));
    expect(result.current.hiddenSummaryCards.has("cost")).toBe(true);
    expect(result.current.hiddenSummaryCards.has("sessions")).toBe(false);

    act(() => result.current.toggleSummaryCard("cost"));
    expect(result.current.hiddenSummaryCards.has("cost")).toBe(false);
  });

  it("FEA-4217: persists and restores the hidden summary cards", () => {
    const { result, unmount } = renderHook(() =>
      useSessionsViewState("sessions:test")
    );
    act(() => result.current.toggleSummaryCard("prs-shipped"));
    expect(result.current.hiddenSummaryCards.has("prs-shipped")).toBe(true);
    unmount();

    const restored = renderHook(() => useSessionsViewState("sessions:test"));
    expect(restored.result.current.hiddenSummaryCards.has("prs-shipped")).toBe(
      true
    );
    expect(restored.result.current.visibleColumns.has("repo")).toBe(true);
  });

  it("FEA-4217: Reset view restores the hidden summary cards along with the columns", () => {
    const { result } = renderHook(() => useSessionsViewState());
    act(() => result.current.toggleSummaryCard("tokens"));
    act(() => result.current.toggleColumn("pr"));
    expect(result.current.hiddenSummaryCards.has("tokens")).toBe(true);
    expect(result.current.visibleColumns.has("pr")).toBe(true);

    act(() => result.current.rememberedStore.resetOptionsMenu?.());

    expect(result.current.hiddenSummaryCards.has("tokens")).toBe(false);
    expect(result.current.hiddenSummaryCards.size).toBe(0);
    expect(result.current.visibleColumns.has("pr")).toBe(false);
  });

  it("keeps the secondary sort rules through Reset view", () => {
    const rules = [
      { direction: SessionSortDir.Asc, fieldId: SessionSortKey.Status },
    ];
    const { result } = renderHook(() => useSessionsViewState());
    act(() => result.current.setSecondarySorts(rules));

    act(() => result.current.rememberedStore.resetOptionsMenu?.());

    expect(result.current.secondarySorts).toEqual(rules);
  });

  it("FEA-4217: degrades a malformed persisted hiddenSummaryCards to nothing hidden", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:test",
      JSON.stringify({
        groupBy: SessionGroupBy.Harness,
        hiddenColumns: ["repo"],
        hiddenSummaryCards: "cost",
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(
      () => useSessionsViewWithGrouping("sessions:test"),
      { wrapper: SessionsRoute }
    );
    expect(result.current.hiddenSummaryCards.size).toBe(0);
    expect(result.current.visibleColumns.has("repo")).toBe(false);
    expect(result.current.groupBy).toBe(SessionGroupBy.Harness);
  });

  it("ISS-5315: degrades an unknown persisted Group-by to None", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:test",
      JSON.stringify({
        groupBy: "repository",
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(
      () => useSessionsViewWithGrouping("sessions:test"),
      { wrapper: SessionsRoute }
    );
    expect(result.current.groupBy).toBe(SessionGroupBy.None);
    expect(result.current.visibleColumns.has("repo")).toBe(true);
  });

  it("FEA-4194: gracefully ignores a legacy persisted quality/showIdle saved view", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:test",
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Desc,
        hiddenColumns: ["branch"],
        quality: "idle",
        showIdle: false,
      })
    );
    const { result } = renderHook(() => useSessionsViewState("sessions:test"));
    expect("quality" in result.current).toBe(false);
    expect(result.current.dateRange).toBe("7d");
    expect(result.current.visibleColumns.has("branch")).toBe(false);
    expect(result.current.visibleColumns.has("repo")).toBe(true);
  });

  it("sets and persists the time window", () => {
    const first = renderHook(() => useSessionsViewState("sessions:test"));
    act(() => first.result.current.setDateRange("30d"));
    expect(first.result.current.dateRange).toBe("30d");

    const second = renderHook(() => useSessionsViewState("sessions:test"));
    expect(second.result.current.dateRange).toBe("30d");
  });

  it("sets the sort key (from unsorted) and toggles direction", () => {
    const { result } = renderHook(() => useSessionsViewState());
    act(() => result.current.setSort(SessionSortKey.Cost, SessionSortDir.Desc));
    expect(result.current.sortKey).toBe(SessionSortKey.Cost);
    act(() => result.current.toggleSortDir());
    expect(result.current.sortDir).toBe(SessionSortDir.Asc);
  });

  it("toggles a column's visibility", () => {
    const { result } = renderHook(() => useSessionsViewState());
    act(() => result.current.toggleColumn("branch"));
    expect(result.current.visibleColumns.has("branch")).toBe(false);
    act(() => result.current.toggleColumn("branch"));
    expect(result.current.visibleColumns.has("branches")).toBe(true);
    expect(result.current.visibleColumns.has("branch")).toBe(false);
  });

  it("FEA-4006: Owner is visible by default and can be hidden + persisted via toggleColumn", () => {
    const first = renderHook(() => useSessionsViewState("sessions:test"));
    expect(first.result.current.visibleColumns.has("owner")).toBe(true);

    act(() => first.result.current.toggleColumn("owner"));
    expect(first.result.current.visibleColumns.has("owner")).toBe(false);

    const second = renderHook(() => useSessionsViewState("sessions:test"));
    expect(second.result.current.visibleColumns.has("owner")).toBe(false);
  });

  it("persists and restores view state by surface key", () => {
    const first = renderHook(() => useSessionsViewState("sessions:test"));
    act(() => {
      first.result.current.setSort(SessionSortKey.User, SessionSortDir.Asc);
      first.result.current.toggleColumn("model");
    });

    const second = renderHook(() => useSessionsViewState("sessions:test"));
    expect(second.result.current.sortKey).toBe(SessionSortKey.User);
    expect(second.result.current.sortDir).toBe(SessionSortDir.Asc);
    expect(second.result.current.visibleColumns.has("model")).toBe(false);
  });

  it("FEA-4150: persists a reordered columnOrder, keeping the always-shown Autonomy column", () => {
    const first = renderHook(() => useSessionsViewState("sessions:test"));
    act(() => {
      first.result.current.setColumnOrder([
        "status",
        "autonomy",
        "owner",
        "future-column",
      ]);
    });

    const second = renderHook(() => useSessionsViewState("sessions:test"));
    expect(second.result.current.columnOrder).toEqual([
      "status",
      "autonomy",
      "owner",
    ]);
  });

  it("restores persisted hidden Branch state and filters unknown columns", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:test",
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Desc,
        hiddenColumns: ["branch", "future-column"],
      })
    );

    const { result } = renderHook(() => useSessionsViewState("sessions:test"));
    expect(result.current.visibleColumns.has("branch")).toBe(false);
    expect(result.current.visibleColumns.has("repo")).toBe(true);
    expect(result.current.visibleColumns.has("pr")).toBe(false);
    expect(result.current.visibleColumns.has("merge")).toBe(false);
    expect([...result.current.visibleColumns]).not.toContain("future-column");
  });

  it("can explicitly hide restored PR and Merge columns", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:test",
      JSON.stringify({
        sortKey: null,
        sortDir: SessionSortDir.Desc,
        hiddenColumns: ["pr", "merge"],
      })
    );

    const { result } = renderHook(() => useSessionsViewState("sessions:test"));
    expect(result.current.visibleColumns.has("pr")).toBe(false);
    expect(result.current.visibleColumns.has("merge")).toBe(false);
    expect(result.current.visibleColumns.has("branches")).toBe(true);
    expect(result.current.visibleColumns.has("branch")).toBe(false);
  });
});

describe("ISS-6005: the hidden-columns saved-view migration", () => {
  it("fixture proof: WITHOUT the migration a persisted view auto-shows a new default-hidden id", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:stamped",
      JSON.stringify({
        hiddenColumns: [],
        viewStateVersions: {
          hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
        },
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(() =>
      useSessionsViewState("sessions:stamped")
    );
    expect(result.current.visibleColumns.has("updated")).toBe(true);
    expect(result.current.visibleColumns.has("pr")).toBe(true);
  });

  it("a View-menu re-enable AFTER the migration sticks across reloads", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:reenable",
      JSON.stringify({
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const first = renderHook(() => useSessionsViewState("sessions:reenable"));
    expect(first.result.current.visibleColumns.has("pr")).toBe(false);

    act(() => first.result.current.toggleColumn("pr"));
    expect(first.result.current.visibleColumns.has("pr")).toBe(true);
    first.unmount();

    const second = renderHook(() => useSessionsViewState("sessions:reenable"));
    expect(second.result.current.visibleColumns.has("pr")).toBe(true);
    expect(second.result.current.visibleColumns.has("merge")).toBe(false);
  });

  it("runs without any flag provider: the parser migrates unconditionally", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:ungated",
      JSON.stringify({
        hiddenColumns: ["model"],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(() =>
      useSessionsViewState("sessions:ungated")
    );
    expect(result.current.visibleColumns.has("pr")).toBe(false);
    expect(result.current.visibleColumns.has("merge")).toBe(false);
    expect(result.current.visibleColumns.has("updated")).toBe(false);
    expect(result.current.visibleColumns.has("model")).toBe(false);
  });

  it("ISS-9447 M3: a view stamped by a NEWER build keeps that stamp AND its ids", () => {
    const futureVersion = SESSIONS_SAVED_VIEW_HIDDEN_VERSION + 1;
    localStorage.setItem(
      "sessions:saved-view:sessions:future",
      JSON.stringify({
        hiddenColumns: ["pr", "merge", "updated", "future-column"],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: { hiddenColumns: futureVersion },
      })
    );

    const { unmount } = renderHook(() =>
      useSessionsViewState("sessions:future")
    );
    unmount();

    const persisted = JSON.parse(
      localStorage.getItem("sessions:saved-view:sessions:future") ?? "{}"
    );
    expect(persisted.hiddenColumns).toContain("future-column");
    expect(persisted.viewStateVersions).toMatchObject({
      hiddenColumns: futureVersion,
    });
    expect(persisted.hiddenColumns).toEqual(
      expect.arrayContaining(["pr", "merge", "updated"])
    );
  });

  it("ISS-9447: Reset view re-stamps the axes it rewrote in the envelope", () => {
    const futureHiddenVersion = SESSIONS_SAVED_VIEW_HIDDEN_VERSION + 1;
    const futureOrderVersion = SESSIONS_SAVED_VIEW_VERSION + 1;
    localStorage.setItem(
      "sessions:saved-view:sessions:reset-stamp",
      JSON.stringify({
        columnOrder: ["repo", "cost"],
        hiddenColumns: ["pr", "merge", "updated", "future-column"],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: {
          axisFromANewerBuild: 9,
          columnOrder: futureOrderVersion,
          hiddenColumns: futureHiddenVersion,
        },
      })
    );

    const { result, unmount } = renderHook(() =>
      useSessionsViewState("sessions:reset-stamp")
    );
    act(() => result.current.rememberedStore.resetOptionsMenu?.());
    unmount();

    const persisted = JSON.parse(
      localStorage.getItem("sessions:saved-view:sessions:reset-stamp") ?? "{}"
    );
    expect(persisted.hiddenColumns).not.toContain("future-column");
    expect(persisted.hiddenColumns).toEqual(
      expect.arrayContaining(["pr", "merge", "updated"])
    );
    expect(persisted.columnOrder).toEqual([]);
    expect(persisted.viewStateVersions).toMatchObject({
      columnOrder: SESSIONS_SAVED_VIEW_VERSION,
      hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
    expect(persisted.viewStateVersions.axisFromANewerBuild).toBe(9);
  });

  it("ISS-9447: the bare resetColumns path re-stamps too, not just Reset view", () => {
    const futureHiddenVersion = SESSIONS_SAVED_VIEW_HIDDEN_VERSION + 1;
    localStorage.setItem(
      "sessions:saved-view:sessions:reset-columns-stamp",
      JSON.stringify({
        hiddenColumns: ["pr", "merge", "updated", "future-column"],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: { hiddenColumns: futureHiddenVersion },
      })
    );

    const { result, unmount } = renderHook(() =>
      useSessionsViewState("sessions:reset-columns-stamp")
    );
    act(() => result.current.resetColumns());
    unmount();

    const persisted = JSON.parse(
      localStorage.getItem(
        "sessions:saved-view:sessions:reset-columns-stamp"
      ) ?? "{}"
    );
    expect(persisted.hiddenColumns).not.toContain("future-column");
    expect(persisted.viewStateVersions).toMatchObject({
      hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
  });
});

describe("ISS-5770: the branch -> branches rename absorbs persisted legacy ids", () => {
  it("keeps a legacy `branch` entry hiding the renamed column", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:legacy-hidden",
      JSON.stringify({
        hiddenColumns: ["branch"],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(() =>
      useSessionsViewState("sessions:legacy-hidden")
    );
    expect(result.current.visibleColumns.has("branches")).toBe(false);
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
      () => useSessionsViewState("sessions:web"),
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
      () => useSessionsViewState("sessions:web"),
      { wrapper: loaded }
    );
    expect(ready.current.isViewReady).toBe(true);
  });

  it("keeps a legacy `branch` entry in its remembered slot in the column order", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:legacy-order",
      JSON.stringify({
        columnOrder: ["branch", "status", "owner"],
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    const { result } = renderHook(() =>
      useSessionsViewState("sessions:legacy-order")
    );
    expect(result.current.columnOrder[0]).toBe("branches");
    expect(result.current.columnOrder).not.toContain("branch");
  });
});

describe("ISS-9447 M0: the Sessions saved-view version markers", () => {
  function readSavedView(key: string): Record<string, unknown> {
    return JSON.parse(localStorage.getItem(key) ?? "{}");
  }

  it("PRESERVES a column-order stamp written by a newer build, alongside that build's ids", () => {
    const storageKey = "sessions:saved-view:sessions:future-order";
    const futureVersion = SESSIONS_SAVED_VIEW_VERSION + 1;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        columnOrder: ["cost", "future-column", "repo"],
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: {
          columnOrder: futureVersion,
          hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
        },
      })
    );

    const { unmount } = renderHook(() =>
      useSessionsViewState("sessions:future-order")
    );
    unmount();

    const persisted = readSavedView(storageKey);
    expect(persisted.viewStateVersions).toMatchObject({
      columnOrder: futureVersion,
    });
    expect(persisted.columnOrder).toEqual(["cost", "repo", "future-column"]);
  });

  it("advances the two markers INDEPENDENTLY - one repair cannot stamp the other as done", () => {
    const storageKey = "sessions:saved-view:sessions:markers";
    const futureOrderVersion = SESSIONS_SAVED_VIEW_VERSION + 1;
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        columnOrder: [],
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: { columnOrder: futureOrderVersion },
      })
    );

    const { unmount } = renderHook(() =>
      useSessionsViewState("sessions:markers")
    );
    unmount();

    const persisted = readSavedView(storageKey);
    expect(persisted.viewStateVersions).toEqual({
      columnOrder: futureOrderVersion,
      hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
    expect(persisted.hiddenColumns).toEqual(
      expect.arrayContaining(["pr", "merge", "updated"])
    );
  });
});

describe("ISS-9447 M2: the Sessions view-state version envelope", () => {
  function readSavedView(key: string): Record<string, unknown> {
    return JSON.parse(localStorage.getItem(key) ?? "{}");
  }

  function roundTrip(persistKey: string): Record<string, unknown> {
    const { unmount } = renderHook(() => useSessionsViewState(persistKey));
    unmount();
    return readSavedView(`sessions:saved-view:${persistKey}`);
  }

  it("carries an envelope stamp for an axis this build does not name", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:future-axis",
      JSON.stringify({
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: {
          axisFromANewerBuild: 9,
          columnOrder: SESSIONS_SAVED_VIEW_VERSION,
          hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
        },
      })
    );

    const persisted = roundTrip("sessions:future-axis");

    expect(persisted.viewStateVersions).toEqual({
      axisFromANewerBuild: 9,
      columnOrder: SESSIONS_SAVED_VIEW_VERSION,
      hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
    });
  });

  it("round-trips a stored columnWidths map instead of overwriting it with {}", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:widths",
      JSON.stringify({
        columnWidths: { cost: 220, "future-column": 180 },
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        viewStateVersions: {
          columnOrder: SESSIONS_SAVED_VIEW_VERSION,
          hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
        },
      })
    );

    const persisted = roundTrip("sessions:widths");

    expect(persisted.columnWidths).toEqual({
      cost: 220,
      "future-column": 180,
    });
  });

  it("restores every sort key verbatim through the rename normalization", () => {
    for (const key of Object.values(SessionSortKey)) {
      localStorage.setItem(
        "sessions:saved-view:sessions:sort-keys",
        JSON.stringify({
          hiddenColumns: [],
          sortDir: SessionSortDir.Asc,
          sortKey: key,
          viewStateVersions: {
            columnOrder: SESSIONS_SAVED_VIEW_VERSION,
            hiddenColumns: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
          },
        })
      );
      const { result, unmount } = renderHook(() =>
        useSessionsViewState("sessions:sort-keys")
      );
      expect(result.current.sortKey).toBe(key);
      unmount();
    }
  });
});

function useSessionsViewWithGrouping(persistKey?: string) {
  const record = useSessionsViewState(persistKey);
  const remembered = useSessionsRememberedView({
    ownerScope: false,
    store: record.rememberedStore,
  });
  return {
    ...record,
    groupBy: remembered.groupBy,
    resetView: remembered.resetView,
    setGroupBy: remembered.setGroupBy,
  };
}

function SessionsRoute({ children }: { children: ReactNode }) {
  const { adapter } = createMemoryNavigation({ initialPath: "/sessions" });
  return <NavigationProvider adapter={adapter}>{children}</NavigationProvider>;
}
