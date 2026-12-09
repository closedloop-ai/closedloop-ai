import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import type { DateRange } from "../../lib/format-utils";
import { sharedWindowRecordKey } from "../../remembered-view/testing/shared-window-record-key";
import { useSharedDateRange } from "../use-shared-date-range";

const SHARED_KEY = "shared:date-range:test";
const LEGACY_KEY = "insights:dashboard-range:test";

afterEach(() => {
  localStorage.clear();
});

describe("useSharedDateRange", () => {
  it("adopts a changed default while no preference is persisted", () => {
    const { result, rerender } = renderHook(
      ({ defaultRange }: { defaultRange: DateRange }) =>
        useSharedDateRange("flagged", defaultRange),
      { initialProps: { defaultRange: "90d" as DateRange } }
    );

    expect(result.current.dateRange).toBe("90d");
    rerender({ defaultRange: "30d" });
    expect(result.current.dateRange).toBe("30d");
    expect(localStorage.getItem("shared:date-range:flagged")).toBeNull();
  });
  it("is pending only for the identity-scoped window, until its identity settles", () => {
    const signedIn = createStaticAuthAdapter({ orgId: "org", userId: "user" });
    const unresolved = createStaticAuthAdapter({
      isLoaded: false,
      orgId: null,
      userId: null,
    });
    const pendingFor = (surface: string, adapter: typeof signedIn): boolean =>
      renderHook(() => useSharedDateRange(surface), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <AuthAdapterProvider adapter={adapter}>
            {children}
          </AuthAdapterProvider>
        ),
      }).result.current.isPending;

    expect(pendingFor("desktop", unresolved)).toBe(true);
    expect(pendingFor("desktop", signedIn)).toBe(false);
    expect(pendingFor("web", unresolved)).toBe(false);
  });
  it("defaults to the 7d window when nothing is persisted", () => {
    const { result } = renderHook(() => useSharedDateRange("test"));
    expect(result.current.dateRange).toBe("7d");
  });

  it("persists and restores a selection", () => {
    const first = renderHook(() => useSharedDateRange("test"));
    act(() => first.result.current.setDateRange("30d"));
    expect(first.result.current.dateRange).toBe("30d");

    const second = renderHook(() => useSharedDateRange("test"));
    expect(second.result.current.dateRange).toBe("30d");
  });

  it("falls back to default for an invalid persisted value", () => {
    localStorage.setItem(SHARED_KEY, JSON.stringify("bogus"));
    const { result } = renderHook(() => useSharedDateRange("test"));
    expect(result.current.dateRange).toBe("7d");
  });

  it("isolates surfaces by key", () => {
    const desktop = renderHook(() => useSharedDateRange("desktop"));
    const web = renderHook(() => useSharedDateRange("web"));

    act(() => desktop.result.current.setDateRange("90d"));

    expect(desktop.result.current.dateRange).toBe("90d");
    expect(web.result.current.dateRange).toBe("7d");
  });

  it("syncs across hook instances via StorageEvent", () => {
    const a = renderHook(() => useSharedDateRange("sync-test"));
    const b = renderHook(() => useSharedDateRange("sync-test"));

    act(() => a.result.current.setDateRange("30d"));

    expect(a.result.current.dateRange).toBe("30d");
    expect(b.result.current.dateRange).toBe("30d");
  });

  it("falls back to default when localStorage.getItem throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });

    const { result } = renderHook(() => useSharedDateRange("test"));
    expect(result.current.dateRange).toBe("7d");

    vi.restoreAllMocks();
  });

  it("does not throw when localStorage.setItem fails (private mode / quota)", () => {
    const { result } = renderHook(() => useSharedDateRange("test"));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    });

    expect(() => act(() => result.current.setDateRange("7d"))).not.toThrow();

    vi.restoreAllMocks();
  });
});

describe("ISS-14571 the window stored before the shared key", () => {
  it("migrates from the legacy dashboard key on first mount", () => {
    localStorage.setItem(LEGACY_KEY, "30d");

    const { result } = renderHook(() => useSharedDateRange("test"));
    expect(result.current.dateRange).toBe("30d");
    expect(localStorage.getItem(SHARED_KEY)).toBe(JSON.stringify("30d"));
    expect(localStorage.getItem(LEGACY_KEY)).toBe("30d");
  });

  it("keeps the shared key over the legacy dashboard key", () => {
    localStorage.setItem(SHARED_KEY, JSON.stringify("30d"));
    localStorage.setItem(LEGACY_KEY, "90d");
    localStorage.setItem("insights:dashboard-range:other", "90d");

    expect(
      renderHook(() => useSharedDateRange("test")).result.current
    ).toMatchObject({ dateRange: "30d" });
    expect(
      renderHook(() => useSharedDateRange("other")).result.current
    ).toMatchObject({ dateRange: "90d" });
  });

  it("ignores an invalid legacy dashboard value and never copies it", () => {
    localStorage.setItem(LEGACY_KEY, "invalid-range");
    localStorage.setItem("insights:dashboard-range:other", "90d");

    expect(
      renderHook(() => useSharedDateRange("test")).result.current
    ).toMatchObject({ dateRange: "7d" });
    expect(
      renderHook(() => useSharedDateRange("other")).result.current
    ).toMatchObject({ dateRange: "90d" });
    expect(localStorage.getItem(SHARED_KEY)).toBeNull();
  });

  describe("the Desktop window on the remembered view", () => {
    const BARE_KEY = "shared:date-range:desktop";

    function signedInWindow(userId: string): DateRange {
      const adapter = createStaticAuthAdapter({ orgId: "org", userId });
      return renderHook(() => useSharedDateRange("desktop"), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <AuthAdapterProvider adapter={adapter}>
            {children}
          </AuthAdapterProvider>
        ),
      }).result.current.dateRange;
    }

    it("reads the browser-global window while the reader's record holds none", () => {
      localStorage.setItem(BARE_KEY, JSON.stringify("30d"));

      expect(signedInWindow("user_a")).toBe("30d");
      expect(localStorage.getItem(BARE_KEY)).toBe(JSON.stringify("30d"));
    });

    it("reads the legacy dashboard window through the browser-global key", () => {
      localStorage.setItem("insights:dashboard-range:desktop", "90d");

      expect(signedInWindow("user_a")).toBe("90d");
    });

    it("keeps the reader's record over the browser-global window", () => {
      localStorage.setItem(
        sharedWindowRecordKey("desktop", "user_a"),
        JSON.stringify({ dateRange: "90d" })
      );
      localStorage.setItem(BARE_KEY, JSON.stringify("30d"));

      expect(signedInWindow("user_a")).toBe("90d");
      expect(signedInWindow("user_b")).toBe("30d");
    });

    it("opens a malformed browser-global window on the default and never writes it", () => {
      localStorage.setItem(BARE_KEY, JSON.stringify("1y"));
      localStorage.setItem("insights:dashboard-range:web", "90d");

      expect(signedInWindow("user_a")).toBe("7d");
      expect(
        localStorage.getItem(sharedWindowRecordKey("desktop", "user_a"))
      ).toBeNull();
      expect(
        renderHook(() => useSharedDateRange("web")).result.current
      ).toMatchObject({ dateRange: "90d" });
    });
  });
});
