import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import { usePersistedTableViewState } from "../use-persisted-table-view-state";
import { VIEW_RESTORE_AUTH_DEADLINE_MS } from "../use-table-view-storage-key";
import {
  COLUMN_IDS,
  type ColumnId,
  type Extras,
  parse,
  render,
  renderAsUser,
  renderHookWithAuth,
  type SortDir,
  type SortKey,
  useTestView,
} from "./persisted-table-view-state.test-support";

afterEach(() => {
  localStorage.clear();
});

describe("usePersistedTableViewState", () => {
  it("returns the configured defaults with all columns visible", () => {
    const { result } = render();
    expect(result.current.sortKey).toBe("name");
    expect(result.current.sortDir).toBe("asc");
    expect(result.current.extras).toEqual({ window: "7d", revealed: false });
    for (const id of COLUMN_IDS) {
      expect(result.current.visibleColumns.has(id)).toBe(true);
    }
  });

  it("sets the sort key (leaving direction) and sets both together", () => {
    const { result } = render();
    act(() => result.current.setSort("date"));
    expect(result.current.sortKey).toBe("date");
    expect(result.current.sortDir).toBe("asc");
    act(() => result.current.setSort("name", "desc"));
    expect(result.current.sortKey).toBe("name");
    expect(result.current.sortDir).toBe("desc");
  });

  it("toggles sort direction between asc and desc", () => {
    const { result } = render();
    act(() => result.current.toggleSortDir());
    expect(result.current.sortDir).toBe("desc");
    act(() => result.current.toggleSortDir());
    expect(result.current.sortDir).toBe("asc");
  });

  it("toggles a column's visibility and resetColumns restores all", () => {
    const { result } = render();
    act(() => result.current.toggleColumn("b"));
    expect(result.current.visibleColumns.has("b")).toBe(false);
    act(() => result.current.toggleColumn("b"));
    expect(result.current.visibleColumns.has("b")).toBe(true);

    act(() => {
      result.current.toggleColumn("a");
      result.current.toggleColumn("c");
    });
    expect(result.current.visibleColumns.has("a")).toBe(false);
    act(() => result.current.resetColumns());
    for (const id of COLUMN_IDS) {
      expect(result.current.visibleColumns.has(id)).toBe(true);
    }
  });

  it("stores a reordered column order and resetColumns clears it (FEA-4021)", () => {
    const { result } = render();
    expect(result.current.columnOrder).toEqual([]);
    act(() => result.current.setColumnOrder(["c", "a", "b"]));
    expect(result.current.columnOrder).toEqual(["c", "a", "b"]);
    act(() => result.current.resetColumns());
    expect(result.current.columnOrder).toEqual([]);
  });

  it("drops unknown ids from a set column order (FEA-4021)", () => {
    const { result } = render();
    act(() => result.current.setColumnOrder(["c", "does-not-exist", "a"]));
    expect(result.current.columnOrder).toEqual(["c", "a"]);
  });

  it("stores a column width and resetColumns clears it (FEA-4168)", () => {
    const { result } = render();
    expect(result.current.columnWidths).toEqual({});
    act(() => result.current.setColumnWidth("b", 240));
    expect(result.current.columnWidths).toEqual({ b: 240 });
    act(() => result.current.resetColumns());
    expect(result.current.columnWidths).toEqual({});
  });

  it("merges widths per column without clobbering the others (FEA-4168)", () => {
    const { result } = render();
    act(() => result.current.setColumnWidth("a", 200));
    act(() => result.current.setColumnWidth("c", 90));
    expect(result.current.columnWidths).toEqual({ a: 200, c: 90 });
  });

  it("ignores a width for an unknown column id (FEA-4168)", () => {
    const { result } = render();
    act(() => result.current.setColumnWidth("does-not-exist", 300));
    expect(result.current.columnWidths).toEqual({});
  });

  it("persists and restores column widths by surface key (FEA-4168)", () => {
    const first = render("web");
    act(() => first.result.current.setColumnWidth("b", 260));
    const stored = JSON.parse(localStorage.getItem("test:view:web") ?? "null");
    expect(stored.columnWidths).toEqual({ b: 260 });
    const second = render("web");
    expect(second.result.current.columnWidths).toEqual({ b: 260 });
  });

  it("drops an unknown/malformed width from a restored view (FEA-4168)", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({
        sortKey: "name",
        sortDir: "asc",
        hiddenColumns: [],
        columnOrder: [],
        columnWidths: { a: 210, zzz: 400, b: Number.NaN },
      })
    );
    const { result } = render("web");
    expect(result.current.columnWidths).toEqual({ a: 210 });
  });

  it("persists and restores the column order by surface key (FEA-4021)", () => {
    const first = render("web");
    act(() => first.result.current.setColumnOrder(["b", "c", "a"]));
    const stored = JSON.parse(localStorage.getItem("test:view:web") ?? "null");
    expect(stored.columnOrder).toEqual(["b", "c", "a"]);

    const second = render("web");
    expect(second.result.current.columnOrder).toEqual(["b", "c", "a"]);
  });

  it("does not touch localStorage without a persistKey", () => {
    const { result } = render();
    act(() => {
      result.current.setSort("date", "desc");
      result.current.setExtras((prev) => ({ ...prev, revealed: true }));
    });
    expect(localStorage.length).toBe(0);
  });

  it("persists and restores sort, columns, and extras by surface key", () => {
    const first = render("web");
    act(() => {
      first.result.current.setSort("date", "desc");
      first.result.current.toggleColumn("a");
      first.result.current.setExtras(() => ({ window: "30d", revealed: true }));
    });

    const second = render("web");
    expect(second.result.current.sortKey).toBe("date");
    expect(second.result.current.sortDir).toBe("desc");
    expect(second.result.current.visibleColumns.has("a")).toBe(false);
    expect(second.result.current.extras).toEqual({
      window: "30d",
      revealed: true,
    });
  });

  it("filters unknown column ids out of a restored view", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({
        sortKey: "name",
        sortDir: "asc",
        hiddenColumns: ["b", "does-not-exist"],
      })
    );
    const { result } = render("web");
    expect(result.current.visibleColumns.has("b")).toBe(false);
    expect([...result.current.visibleColumns]).not.toContain("does-not-exist");
  });

  it("persists extras into the same single localStorage object as sort/columns", () => {
    const { result } = render("web");
    act(() => {
      result.current.setSort("date", "desc");
      result.current.toggleColumn("c");
      result.current.setExtras(() => ({ window: "30d", revealed: true }));
    });
    const stored = JSON.parse(localStorage.getItem("test:view:web") ?? "null");
    expect(stored).toMatchObject({
      sortKey: "date",
      sortDir: "desc",
      hiddenColumns: ["c"],
      window: "30d",
      revealed: true,
    });
  });

  it("returns the defaults on the FIRST render even when a differing view is saved (no hydration divergence)", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: ["a"],
        window: "30d",
        revealed: true,
      })
    );

    const renders: {
      sortKey: SortKey;
      sortDir: SortDir;
      window: Extras["window"];
      hiddenA: boolean;
    }[] = [];
    renderHook(() => {
      const view = usePersistedTableViewState<
        SortKey,
        SortDir,
        ColumnId,
        Extras
      >({
        persistKey: "web",
        keyPrefix: "test:view:",
        columnIds: COLUMN_IDS,
        defaultSortKey: "name",
        defaultSortDir: "asc",
        sortDirs: ["asc", "desc"],
        defaultExtras: { window: "7d", revealed: false },
        parse,
      });
      renders.push({
        sortKey: view.sortKey,
        sortDir: view.sortDir,
        window: view.extras.window,
        hiddenA: !view.visibleColumns.has("a"),
      });
      return view;
    });

    expect(renders[0]).toEqual({
      sortKey: "name",
      sortDir: "asc",
      window: "7d",
      hiddenA: false,
    });

    const settled = renders.at(-1);
    expect(settled).toEqual({
      sortKey: "date",
      sortDir: "desc",
      window: "30d",
      hiddenA: true,
    });
  });

  it("does not clobber the saved view with defaults during the mount-time restore", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: ["b"],
        window: "30d",
        revealed: true,
      })
    );
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    render("web");

    const branchWrites = setItemSpy.mock.calls.filter(
      ([key]) => key === "test:view:web"
    );
    for (const [, value] of branchWrites) {
      const written = JSON.parse(value);
      expect(written.sortKey).toBe("date");
    }

    const stored = JSON.parse(localStorage.getItem("test:view:web") ?? "null");
    expect(stored).toMatchObject({
      sortKey: "date",
      sortDir: "desc",
      hiddenColumns: ["b"],
      window: "30d",
      revealed: true,
    });
    setItemSpy.mockRestore();
  });
});

describe("usePersistedTableViewState per-user namespacing (FEA-4168)", () => {
  it("namespaces the storage key by the signed-in user id", () => {
    const { result } = renderAsUser("user_alice");
    act(() => result.current.setColumnWidth("b", 260));
    expect(localStorage.getItem("test:view:web:u:user_alice")).not.toBeNull();
    expect(localStorage.getItem("test:view:web")).toBeNull();
    const stored = JSON.parse(
      localStorage.getItem("test:view:web:u:user_alice") ?? "null"
    );
    expect(stored.columnWidths).toEqual({ b: 260 });
  });

  it("keeps two users' layouts isolated under the same surface key", () => {
    const alice = renderAsUser("user_alice");
    act(() => alice.result.current.setColumnWidth("a", 200));

    const bob = renderAsUser("user_bob");
    expect(bob.result.current.columnWidths).toEqual({});
    act(() => bob.result.current.setColumnWidth("c", 90));

    expect(
      JSON.parse(localStorage.getItem("test:view:web:u:user_alice") ?? "null")
        .columnWidths
    ).toEqual({ a: 200 });
    expect(
      JSON.parse(localStorage.getItem("test:view:web:u:user_bob") ?? "null")
        .columnWidths
    ).toEqual({ c: 90 });
  });

  it("falls back to the legacy un-namespaced key when signed out", () => {
    const { result } = renderAsUser(null);
    act(() => result.current.setColumnWidth("b", 240));
    expect(localStorage.getItem("test:view:web")).not.toBeNull();
    const stored = JSON.parse(localStorage.getItem("test:view:web") ?? "null");
    expect(stored.columnWidths).toEqual({ b: 240 });
  });

  it("ISS-14571 restores a signed-in user's pre-namespacing view from the legacy key (FEA-4168 migration)", () => {
    const legacy = JSON.stringify({
      sortKey: "date",
      sortDir: "desc",
      hiddenColumns: ["a"],
      window: "30d",
      revealed: true,
    });
    localStorage.setItem("test:view:web", legacy);

    const { result } = renderAsUser("user_carol");
    expect(result.current.sortKey).toBe("date");
    expect(result.current.sortDir).toBe("desc");
    expect(result.current.visibleColumns.has("a")).toBe(false);
    expect(result.current.extras).toEqual({ window: "30d", revealed: true });

    const migrated = JSON.parse(
      localStorage.getItem("test:view:web:u:user_carol") ?? "null"
    );
    expect(migrated).toMatchObject({ sortKey: "date", sortDir: "desc" });
    expect(localStorage.getItem("test:view:web")).toBe(legacy);
  });

  it("ISS-14571 reads the per-user view over the legacy key, and the legacy key for a reader with none", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({ sortKey: "date", sortDir: "desc" })
    );
    localStorage.setItem(
      "test:view:web:u:user_dave",
      JSON.stringify({ sortKey: "name", sortDir: "asc" })
    );

    expect(renderAsUser("user_dave").result.current.sortDir).toBe("asc");
    expect(renderAsUser("user_erin").result.current.sortDir).toBe("desc");
  });

  it("ISS-14571 opens a malformed legacy view on the defaults and never writes it", () => {
    localStorage.setItem("test:view:web", "{not json");
    localStorage.setItem(
      "test:view:other",
      JSON.stringify({ sortKey: "date", sortDir: "desc" })
    );

    const malformed = renderAsUser("user_frank").result.current;
    expect(malformed.sortKey).toBe("name");
    expect(malformed.sortDir).toBe("asc");
    expect(localStorage.getItem("test:view:web:u:user_frank")).toBeNull();
    expect(localStorage.getItem("test:view:web")).toBe("{not json");
    expect(renderAsUser("user_frank", "other").result.current.sortKey).toBe(
      "date"
    );
  });

  it("ISS-14571 keeps a per-user view this build cannot decode over the legacy key, and writes neither", () => {
    localStorage.setItem("test:view:web:u:user_gina", "42");
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({ sortKey: "date", sortDir: "desc" })
    );
    localStorage.setItem(
      "test:view:other",
      JSON.stringify({ sortKey: "date", sortDir: "desc" })
    );

    const undecodable = renderAsUser("user_gina").result.current;
    expect(undecodable.sortKey).toBe("name");
    expect(localStorage.getItem("test:view:web:u:user_gina")).toBe("42");
    expect(renderAsUser("user_gina", "other").result.current.sortKey).toBe(
      "date"
    );
  });

  it("ISS-14571 does not restore again when only the organization changes", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({ sortKey: "date", sortDir: "desc" })
    );
    const readiness: boolean[] = [];
    const view = renderHookWithAuth(
      () => {
        const state = useTestView("web");
        readiness.push(state.isViewReady);
        return state;
      },
      { orgId: "org_a", userId: "user_hal" }
    );
    expect(view.result.current.sortKey).toBe("date");
    const settled = readiness.length;

    view.setAuth({ orgId: "org_b", userId: "user_hal" });

    expect(readiness.slice(settled)).not.toContain(false);
  });

  it("prefers the per-user view over the legacy key when both exist (FEA-4168)", () => {
    localStorage.setItem(
      "test:view:web",
      JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: ["a"],
        window: "30d",
        revealed: true,
      })
    );
    localStorage.setItem(
      "test:view:web:u:user_dave",
      JSON.stringify({
        sortKey: "name",
        sortDir: "asc",
        hiddenColumns: ["c"],
        window: "7d",
        revealed: false,
      })
    );

    const { result } = renderAsUser("user_dave");
    expect(result.current.sortKey).toBe("name");
    expect(result.current.sortDir).toBe("asc");
    expect(result.current.visibleColumns.has("a")).toBe(true);
    expect(result.current.visibleColumns.has("c")).toBe(false);
  });

  it("re-restores the new user's view on an in-place account switch", () => {
    localStorage.setItem(
      "test:view:web:u:user_alice",
      JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: ["a"],
        window: "30d",
        revealed: true,
      })
    );
    localStorage.setItem(
      "test:view:web:u:user_bob",
      JSON.stringify({
        sortKey: "name",
        sortDir: "asc",
        hiddenColumns: ["c"],
        window: "7d",
        revealed: false,
      })
    );

    let currentUser = "user_alice";
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ userId: currentUser })}
      >
        {children}
      </AuthAdapterProvider>
    );
    const { result, rerender } = renderHook(
      () =>
        usePersistedTableViewState<SortKey, SortDir, ColumnId, Extras>({
          persistKey: "web",
          keyPrefix: "test:view:",
          columnIds: COLUMN_IDS,
          defaultSortKey: "name",
          defaultSortDir: "asc",
          sortDirs: ["asc", "desc"],
          defaultExtras: { window: "7d", revealed: false },
          parse,
        }),
      { wrapper }
    );

    expect(result.current.sortKey).toBe("date");
    expect(result.current.visibleColumns.has("a")).toBe(false);

    currentUser = "user_bob";
    act(() => rerender());

    expect(result.current.sortKey).toBe("name");
    expect(result.current.visibleColumns.has("a")).toBe(true);
    expect(result.current.visibleColumns.has("c")).toBe(false);
  });
});

function renderWithAuth(auth: { isLoaded: boolean }, persistKey?: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider
      adapter={createStaticAuthAdapter({
        isLoaded: auth.isLoaded,
        userId: "user_alice",
      })}
    >
      {children}
    </AuthAdapterProvider>
  );
  return renderHook(() => useTestView(persistKey), { wrapper });
}

function renderTracedWithAuth(
  auth: { isLoaded: boolean },
  seen: { ready: boolean; sortKey: SortKey }[]
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider
      adapter={createStaticAuthAdapter({
        isLoaded: auth.isLoaded,
        userId: "user_alice",
      })}
    >
      {children}
    </AuthAdapterProvider>
  );
  return renderHook(
    () => {
      const view = useTestView("web");
      seen.push({ ready: view.isViewReady, sortKey: view.sortKey });
      return view;
    },
    { wrapper }
  );
}

describe("usePersistedTableViewState / isViewReady", () => {
  it("stays shut while auth hydrates, then opens WITH the restored view applied", () => {
    localStorage.setItem(
      "test:view:web:u:user_alice",
      JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: [],
        window: "30d",
        revealed: true,
      })
    );

    const auth = { isLoaded: false };
    const { result, rerender } = renderWithAuth(auth, "web");

    expect(result.current.isViewReady).toBe(false);
    expect(result.current.extras.window).toBe("7d");

    auth.isLoaded = true;
    act(() => rerender());

    expect(result.current.isViewReady).toBe(true);
    expect(result.current.extras.window).toBe("30d");
    expect(result.current.sortKey).toBe("date");
  });

  it("is ready immediately on a surface that does not persist", () => {
    const { result } = renderWithAuth({ isLoaded: false });

    expect(result.current.isViewReady).toBe(true);
  });

  it("opens on the default view when auth never resolves", () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(
        "test:view:web:u:user_alice",
        JSON.stringify({
          sortKey: "date",
          sortDir: "desc",
          hiddenColumns: [],
          window: "30d",
          revealed: true,
        })
      );

      const { result } = renderWithAuth({ isLoaded: false }, "web");
      expect(result.current.isViewReady).toBe(false);

      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));

      expect(result.current.isViewReady).toBe(true);
      expect(result.current.extras.window).toBe("7d");
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores the LEGACY saved view when auth never resolves (ISS-8262)", () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(
        "test:view:web",
        JSON.stringify({
          sortKey: "date",
          sortDir: "desc",
          hiddenColumns: ["b"],
          window: "30d",
          revealed: true,
        })
      );

      const { result } = renderWithAuth({ isLoaded: false }, "web");
      expect(result.current.isViewReady).toBe(false);
      expect(result.current.sortKey).toBe("name");

      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));

      expect(result.current.isViewReady).toBe(true);
      expect(result.current.sortKey).toBe("date");
      expect(result.current.sortDir).toBe("desc");
      expect(result.current.extras.window).toBe("30d");
      expect(result.current.visibleColumns.has("b")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never opens the gate on the defaults while a legacy view is restorable (ISS-8262)", () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(
        "test:view:web",
        JSON.stringify({
          sortKey: "date",
          sortDir: "desc",
          hiddenColumns: [],
          window: "30d",
          revealed: true,
        })
      );

      const seen: { ready: boolean; sortKey: SortKey }[] = [];
      renderTracedWithAuth({ isLoaded: false }, seen);

      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));

      const opened = seen.filter((frame) => frame.ready);
      expect(opened.length).toBeGreaterThan(0);
      for (const frame of opened) {
        expect(frame.sortKey).toBe("date");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not PERSIST under the legacy key when auth never resolves (ISS-8262)", () => {
    vi.useFakeTimers();
    try {
      const stored = JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: [],
        window: "30d",
        revealed: true,
      });
      localStorage.setItem("test:view:web", stored);

      const { result } = renderWithAuth({ isLoaded: false }, "web");
      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));
      act(() => result.current.setSort("name", "asc"));

      expect(localStorage.getItem("test:view:web")).toBe(stored);
    } finally {
      vi.useRealTimers();
    }
  });

  it("supersedes the deadline restore with the viewer's own view when auth resolves late (ISS-8262)", () => {
    vi.useFakeTimers();
    try {
      const legacy = JSON.stringify({
        sortKey: "date",
        sortDir: "desc",
        hiddenColumns: ["a"],
        window: "30d",
        revealed: true,
      });
      localStorage.setItem("test:view:web", legacy);
      localStorage.setItem(
        "test:view:web:u:user_alice",
        JSON.stringify({
          sortKey: "name",
          sortDir: "asc",
          hiddenColumns: ["c"],
          window: "7d",
          revealed: false,
        })
      );

      let authLoaded = false;
      const wrapper = ({ children }: { children: ReactNode }) => (
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            isLoaded: authLoaded,
            userId: authLoaded ? "user_alice" : null,
          })}
        >
          {children}
        </AuthAdapterProvider>
      );
      const { result, rerender } = renderHook(() => useTestView("web"), {
        wrapper,
      });

      act(() => vi.advanceTimersByTime(VIEW_RESTORE_AUTH_DEADLINE_MS));
      expect(result.current.sortKey).toBe("date");
      expect(result.current.visibleColumns.has("a")).toBe(false);

      authLoaded = true;
      act(() => rerender());

      expect(result.current.sortKey).toBe("name");
      expect(result.current.visibleColumns.has("a")).toBe(true);
      expect(result.current.visibleColumns.has("c")).toBe(false);
      expect(result.current.extras.window).toBe("7d");
      expect(localStorage.getItem("test:view:web")).toBe(legacy);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("usePersistedTableViewState — a default-hidden set that resolves late", () => {
  it("re-applies a default-hidden set that changed after mount", () => {
    let defaultHidden: readonly ColumnId[] = [];
    const { result, rerender } = renderHook(() =>
      useTestView(undefined, defaultHidden)
    );

    expect(result.current.visibleColumns.has("b")).toBe(true);

    defaultHidden = ["b"];
    act(() => rerender());

    expect(result.current.visibleColumns.has("b")).toBe(false);
    expect(result.current.visibleColumns.has("a")).toBe(true);
    expect(result.current.visibleColumns.has("c")).toBe(true);
  });

  it("re-applies a late default-hidden set on a PERSISTING surface with no prior view", () => {
    let defaultHidden: readonly ColumnId[] = [];
    const { result, rerender } = renderHook(() =>
      useTestView("web", defaultHidden)
    );

    expect(result.current.visibleColumns.has("b")).toBe(true);
    expect(localStorage.getItem("test:view:web")).toBeNull();

    defaultHidden = ["b"];
    act(() => rerender());

    expect(result.current.visibleColumns.has("b")).toBe(false);
    expect(result.current.visibleColumns.has("a")).toBe(true);
    expect(result.current.visibleColumns.has("c")).toBe(true);
  });

  it("leaves a view the user shaped alone when the default-hidden set resolves late", () => {
    let defaultHidden: readonly ColumnId[] = [];
    const { result, rerender } = renderHook(() =>
      useTestView("web", defaultHidden)
    );

    act(() => result.current.setSort("date", "desc"));
    expect(localStorage.getItem("test:view:web")).not.toBeNull();

    defaultHidden = ["b"];
    act(() => rerender());

    expect(result.current.visibleColumns.has("b")).toBe(true);
    expect(result.current.sortKey).toBe("date");
  });
});
