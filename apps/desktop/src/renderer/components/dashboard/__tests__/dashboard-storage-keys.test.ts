import { afterEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import {
  dashboardOnboardedStorageKey,
  readFlag,
  writeFlag,
} from "../dashboard-storage-keys";

function stubThrowingLocalStorage(): void {
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("localStorage read blocked");
    },
    setItem: () => {
      throw new Error("localStorage write blocked");
    },
    removeItem: () => undefined,
    clear: () => undefined,
    key: () => null,
    length: 0,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("first-run storage flags", () => {
  it("reads a blocked store as unset instead of throwing", () => {
    stubThrowingLocalStorage();

    expect(readFlag(dashboardOnboardedStorageKey)).toBe(false);
  });

  it("swallows a blocked write instead of throwing", () => {
    stubThrowingLocalStorage();

    expect(() => writeFlag(dashboardOnboardedStorageKey)).not.toThrow();
  });

  it("still round-trips through a working store", () => {
    stubLocalStorage();

    expect(readFlag(dashboardOnboardedStorageKey)).toBe(false);
    writeFlag(dashboardOnboardedStorageKey);
    expect(readFlag(dashboardOnboardedStorageKey)).toBe(true);
  });
});
