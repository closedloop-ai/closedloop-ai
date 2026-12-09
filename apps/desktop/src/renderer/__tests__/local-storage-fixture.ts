import { afterEach, beforeEach, vi } from "vitest";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../components/dashboard/dashboard-storage-keys";

export function installLocalStorage(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "localStorage"
  );
  const entries = new Map<string, string>();
  const storage = {
    clear: vi.fn(() => entries.clear()),
    getItem: vi.fn((key: string) =>
      entries.has(key) ? (entries.get(key) ?? null) : null
    ),
    key: vi.fn((index: number) => Array.from(entries.keys())[index] ?? null),
    get length() {
      return entries.size;
    },
    removeItem: vi.fn((key: string) => {
      entries.delete(key);
    }),
    setItem: vi.fn((key: string, value: string) => {
      entries.set(key, value);
    }),
  } satisfies Storage;

  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
  storage.setItem(dashboardOnboardedStorageKey, DASHBOARD_FLAG_SET);
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(window, "localStorage");
      return;
    }
    Object.defineProperty(window, "localStorage", originalDescriptor);
  };
}

export function setupReturningInstallStorage(): void {
  let restore: (() => void) | undefined;

  beforeEach(() => {
    restore = installLocalStorage();
    window.localStorage.setItem(dashboardOnboardedStorageKey, "1");
  });

  afterEach(() => {
    restore?.();
    restore = undefined;
  });
}
