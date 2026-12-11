import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import { resolveGitHubDataConnected } from "@repo/api/src/types/github-data-connected";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDesktopGitHubIntegrationStatus } from "../desktop-github-integration-status";

type DesktopApiStub = {
  getGitHubIntegrationStatus?: () => Promise<GitHubIntegrationStatus | null>;
};

function statusFixture({
  connected,
}: {
  connected: boolean;
}): GitHubIntegrationStatus {
  return {
    connected,
    githubDataConnection: { connected },
  } as GitHubIntegrationStatus;
}

const DESKTOP_API_KEY = "desktopApi";
let originalDesktopApi: PropertyDescriptor | undefined;

function stubDesktopApi(api: DesktopApiStub | undefined): void {
  originalDesktopApi ??= Object.getOwnPropertyDescriptor(
    globalThis.window,
    DESKTOP_API_KEY
  );
  if (api === undefined) {
    Reflect.deleteProperty(globalThis.window, DESKTOP_API_KEY);
    return;
  }
  Reflect.set(globalThis.window, DESKTOP_API_KEY, api);
}

afterEach(() => {
  if (originalDesktopApi) {
    Object.defineProperty(
      globalThis.window,
      DESKTOP_API_KEY,
      originalDesktopApi
    );
  } else {
    Reflect.deleteProperty(globalThis.window, DESKTOP_API_KEY);
  }
  originalDesktopApi = undefined;
  vi.restoreAllMocks();
});

describe("useDesktopGitHubIntegrationStatus, read as a connection verdict", () => {
  it("reports UNKNOWN before the read lands, never disconnected", () => {
    stubDesktopApi({ getGitHubIntegrationStatus: () => new Promise(() => {}) });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );

    expect(result.current).toBeUndefined();
  });

  it("reports connected from the either-source field", async () => {
    stubDesktopApi({
      getGitHubIntegrationStatus: () =>
        Promise.resolve(statusFixture({ connected: true })),
    });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );

    await waitFor(() => expect(result.current).toBe(true));
  });

  it("reports disconnected only when the payload actually says so", async () => {
    stubDesktopApi({
      getGitHubIntegrationStatus: () =>
        Promise.resolve(statusFixture({ connected: false })),
    });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );

    await waitFor(() => expect(result.current).toBe(false));
  });

  it("stays UNKNOWN on a payload carrying neither connection field", async () => {
    const getGitHubIntegrationStatus = vi.fn().mockResolvedValue({});
    stubDesktopApi({ getGitHubIntegrationStatus });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );

    await waitFor(() => expect(getGitHubIntegrationStatus).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });

  it("stays UNKNOWN when the IPC read rejects", async () => {
    const getGitHubIntegrationStatus = vi
      .fn()
      .mockRejectedValue(new Error("ipc down"));
    stubDesktopApi({ getGitHubIntegrationStatus });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );

    await waitFor(() => expect(getGitHubIntegrationStatus).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });

  it("stays UNKNOWN when the preload bridge is absent entirely", async () => {
    stubDesktopApi(undefined);

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );

    await waitFor(() => expect(result.current).toBeUndefined());
  });

  it("ignores an older read that lands after a newer one", async () => {
    const resolvers: ((value: GitHubIntegrationStatus | null) => void)[] = [];
    stubDesktopApi({
      getGitHubIntegrationStatus: () =>
        new Promise<GitHubIntegrationStatus | null>((resolve) => {
          resolvers.push(resolve);
        }),
    });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(resolvers.length).toBe(2));

    await act(async () => {
      resolvers[1](statusFixture({ connected: true }));
      await Promise.resolve();
    });
    await act(async () => {
      resolvers[0](statusFixture({ connected: false }));
      await Promise.resolve();
    });

    expect(result.current).toBe(true);
  });

  it("re-reads on focus, so a completed connect clears the ask", async () => {
    let connected = false;
    const getGitHubIntegrationStatus = vi.fn(() =>
      Promise.resolve(statusFixture({ connected }))
    );
    stubDesktopApi({ getGitHubIntegrationStatus });

    const { result } = renderHook(() =>
      resolveGitHubDataConnected(useDesktopGitHubIntegrationStatus())
    );
    await waitFor(() => expect(result.current).toBe(false));

    connected = true;
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(result.current).toBe(true));
    expect(getGitHubIntegrationStatus).toHaveBeenCalledTimes(2);
  });
});
