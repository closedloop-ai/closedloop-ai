import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resetWebAppOriginCacheForTests,
  useWebAppOrigin,
} from "../use-web-app-origin";

function installSettings(settings: unknown) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getSettings: vi.fn(() => Promise.resolve(settings)) },
  });
}

afterEach(() => {
  Reflect.deleteProperty(window, "desktopApi");
  resetWebAppOriginCacheForTests();
});

describe("useWebAppOrigin (ISS-4898)", () => {
  it("resolves the configured origin", async () => {
    installSettings({ webAppOrigin: "https://app.stage.example" });

    const { result } = renderHook(() => useWebAppOrigin());

    await waitFor(() =>
      expect(result.current.origin).toBe("https://app.stage.example")
    );
  });

  it("normalizes a configured value that carries a path", async () => {
    installSettings({
      webAppOrigin: "https://app.stage.example/some/path",
    });

    const { result } = renderHook(() => useWebAppOrigin());

    await waitFor(() =>
      expect(result.current.origin).toBe("https://app.stage.example")
    );
  });

  it("is unresolved on the first render, before the settings read settles", () => {
    installSettings({ webAppOrigin: "https://app.stage.example" });

    const { result } = renderHook(() => useWebAppOrigin());

    expect(result.current.origin).toBeNull();
    expect(result.current.isResolved).toBe(false);
  });

  it.each([
    ["an unset origin", {}],
    ["a blank origin", { webAppOrigin: "   " }],
    ["a malformed origin", { webAppOrigin: "not a url" }],
    ["a non-http scheme", { webAppOrigin: "file:///etc/passwd" }],
    ["a non-object settings payload", "nope"],
  ])("stays unresolved for %s", async (_label, settings) => {
    installSettings(settings);

    const { result } = renderHook(() => useWebAppOrigin());

    await waitFor(() =>
      expect(window.desktopApi?.getSettings).toHaveBeenCalled()
    );
    await waitFor(() => expect(result.current.isResolved).toBe(true));
    expect(result.current.origin).toBeNull();
  });

  it("stays unresolved when the settings bridge is absent", async () => {
    Reflect.deleteProperty(window, "desktopApi");

    const { result } = renderHook(() => useWebAppOrigin());

    expect(result.current.origin).toBeNull();
    await waitFor(() => expect(result.current.isResolved).toBe(true));
  });

  it("stays unresolved when the settings read rejects", async () => {
    const getSettings = vi.fn(() => Promise.reject(new Error("boom")));
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getSettings },
    });

    const { result } = renderHook(() => useWebAppOrigin());

    await waitFor(() => expect(getSettings).toHaveBeenCalled());
    await waitFor(() => expect(result.current.isResolved).toBe(true));
    expect(result.current.origin).toBeNull();
  });
});
