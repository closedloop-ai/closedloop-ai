import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_FLAG_SET,
  dashboardTourSeenStorageKey,
} from "../../dashboard-storage-keys";
import {
  DashboardTourRecord,
  readDashboardTourRecord,
} from "../guest-tour-record";

function stubStore(seed?: string) {
  const store = new Map<string, string>();
  if (seed !== undefined) {
    store.set(dashboardTourSeenStorageKey, seed);
  }
  const setItem = vi.fn((key: string, value: string) => {
    store.set(key, value);
  });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem,
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  });
  return { setItem, store };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readDashboardTourRecord — only a dismissal suppresses", () => {
  it("reads an install that was shown the tour and ended it as dismissed", () => {
    stubStore(DASHBOARD_FLAG_SET);

    expect(readDashboardTourRecord()).toBe(DashboardTourRecord.Dismissed);
  });

  it("reads a fresh install as first run", () => {
    stubStore();

    expect(readDashboardTourRecord()).toBe(DashboardTourRecord.FirstRun);
  });

  it("reads a cleared store as first run", () => {
    stubStore(DASHBOARD_FLAG_SET);
    localStorage.removeItem(dashboardTourSeenStorageKey);

    expect(readDashboardTourRecord()).toBe(DashboardTourRecord.FirstRun);
  });

  const CORRUPT_VALUES = ["0", "true", "yes", '{"seen":true}', "", " 1"];

  it.each(CORRUPT_VALUES)(
    "reads the unparseable record %j as first run",
    (value) => {
      stubStore(value);

      expect(readDashboardTourRecord()).toBe(DashboardTourRecord.FirstRun);
    }
  );

  it("reads a store that cannot answer as first run", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: vi.fn(),
    });

    expect(readDashboardTourRecord()).toBe(DashboardTourRecord.FirstRun);
  });

  it("leaves an unparseable record exactly as it found it", () => {
    const { setItem, store } = stubStore('{"seen":true}');

    expect(readDashboardTourRecord()).toBe(DashboardTourRecord.FirstRun);
    expect(setItem).not.toHaveBeenCalled();
    expect(store.get(dashboardTourSeenStorageKey)).toBe('{"seen":true}');
  });
});
