import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import { GitHubOAuthRequiredReason } from "@repo/api/src/types/github";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { branchesKeys } from "@repo/app/branches/hooks/use-branches";
import { githubKeys } from "@repo/app/github/hooks/use-github-integration";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import {
  DesktopGitHubConnectState,
  useDesktopGitHubConnect,
} from "../use-desktop-github-connect";

const { useDesktopAuthMock } = vi.hoisted(() => ({
  useDesktopAuthMock: vi.fn(),
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

const githubStatus = vi.hoisted(() => ({
  data: undefined as GitHubIntegrationStatus | undefined,
}));
vi.mock(
  "@repo/app/github/hooks/use-github-integration",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/github/hooks/use-github-integration")
      >();
    return {
      ...actual,
      useGitHubIntegrationStatus: ({
        enabled = true,
      }: {
        enabled?: boolean;
      } = {}) => ({
        data: enabled ? githubStatus.data : undefined,
        isPending: false,
      }),
    };
  }
);

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const REVOKED_GRANT_STATUS: GitHubIntegrationStatus = {
  connected: false,
  githubDataConnection: {
    connected: false,
    sources: [],
    oauthRequiredReasons: [GitHubOAuthRequiredReason.CredentialRevoked],
  },
};

describe("useDesktopGitHubConnect", () => {
  afterEach(() => {
    githubStatus.data = undefined;
    vi.restoreAllMocks();
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("invalidates GitHub on the app client and Branch reads on the injected client", async () => {
    const appClient = new QueryClient();
    const branchesClient = new QueryClient();
    const appInvalidate = vi.spyOn(appClient, "invalidateQueries");
    const branchesInvalidate = vi.spyOn(branchesClient, "invalidateQueries");
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        openGitHubConnect: vi.fn(async () => ({ ok: true })),
      },
    });

    const { result } = renderHook(() => useDesktopGitHubConnect("/branches"), {
      wrapper: connectWrapper(appClient, branchesClient),
    });

    await act(() => result.current.connectGitHub());

    expect(appInvalidate).toHaveBeenCalledWith({ queryKey: githubKeys.all });
    expect(appInvalidate).not.toHaveBeenCalledWith({
      queryKey: branchesKeys.all,
    });
    expect(branchesInvalidate).toHaveBeenCalledWith({
      queryKey: branchesKeys.all,
    });
  });

  it.each([
    [DesktopAuthStatus.Authenticated, GitHubConnectAction.Connect],
    [DesktopAuthStatus.SignedOut, GitHubConnectAction.SignUp],
  ])("declares the %s connect target as %s", (status, expected) => {
    useDesktopAuthMock.mockReturnValue({
      state: { status },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });

    const { result } = renderHook(() => useDesktopGitHubConnect("/branches"), {
      wrapper: connectWrapper(new QueryClient(), new QueryClient()),
    });

    expect(result.current.connectTarget.action).toBe(expected);
    expect(result.current.connectTarget.onConnect).toBe(
      result.current.connectGitHub
    );
  });

  it("resolves a revoked grant as a reconnect without being asked to", () => {
    githubStatus.data = REVOKED_GRANT_STATUS;
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });

    const { result } = renderHook(() => useDesktopGitHubConnect("/branches"), {
      wrapper: connectWrapper(new QueryClient(), new QueryClient()),
    });

    expect(result.current.connectTarget.action).toBe(
      GitHubConnectAction.Reconnect
    );
  });

  it.each([
    ["rejects", vi.fn(() => Promise.reject(new Error("bridge down")))],
    ["returns not-ok", vi.fn(async () => ({ ok: false }))],
  ])(
    "reports a sign-in that %s as the sign-in step, not the GitHub connect",
    async (_label, beginSignIn) => {
      useDesktopAuthMock.mockReturnValue({
        state: { status: DesktopAuthStatus.SignedOut },
        beginSignIn,
      });
      const openGitHubConnect = vi.fn(async () => ({ ok: true }));
      Object.defineProperty(window, "desktopApi", {
        configurable: true,
        value: { openGitHubConnect },
      });

      const { result } = renderHook(
        () => useDesktopGitHubConnect("/branches"),
        {
          wrapper: connectWrapper(new QueryClient(), new QueryClient()),
        }
      );

      await act(() => result.current.connectGitHub());

      expect(result.current.connectState).toBe(
        DesktopGitHubConnectState.SignInRequired
      );
      expect(openGitHubConnect).not.toHaveBeenCalled();
    }
  );

  it("asks for the returned account to be confirmed before it is adopted", async () => {
    const beginSignIn = vi.fn(async () => ({ ok: true }));
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.SignedOut },
      beginSignIn,
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { openGitHubConnect: vi.fn(async () => ({ ok: true })) },
    });

    const { result } = renderHook(() => useDesktopGitHubConnect("/branches"), {
      wrapper: connectWrapper(new QueryClient(), new QueryClient()),
    });

    await act(() => result.current.connectGitHub());

    expect(beginSignIn).toHaveBeenCalledTimes(1);
    expect(beginSignIn).toHaveBeenCalledWith(undefined, undefined, undefined, {
      confirmAccount: true,
    });
  });

  it("reports a rejected connect handoff as the connect step", async () => {
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        openGitHubConnect: vi.fn(() => Promise.reject(new Error("ipc down"))),
      },
    });

    const { result } = renderHook(() => useDesktopGitHubConnect("/branches"), {
      wrapper: connectWrapper(new QueryClient(), new QueryClient()),
    });

    await act(() => result.current.connectGitHub());

    expect(result.current.connectState).toBe(DesktopGitHubConnectState.Failed);
  });

  it("re-runs only the GitHub step when the session already exists", async () => {
    const beginSignIn = vi.fn(async () => ({ ok: true }));
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated },
      beginSignIn,
    });
    let openCalls = 0;
    const openGitHubConnect = vi.fn(() => {
      openCalls += 1;
      return Promise.resolve({ ok: openCalls > 1 });
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { openGitHubConnect },
    });

    const { result } = renderHook(() => useDesktopGitHubConnect("/branches"), {
      wrapper: connectWrapper(new QueryClient(), new QueryClient()),
    });

    await act(() => result.current.connectGitHub());
    expect(result.current.connectState).toBe(DesktopGitHubConnectState.Failed);

    await act(() => result.current.connectGitHub());

    expect(result.current.connectState).toBe(DesktopGitHubConnectState.Opened);
    expect(openGitHubConnect).toHaveBeenCalledTimes(2);
    expect(beginSignIn).not.toHaveBeenCalled();
  });

  it("takes a caller-supplied action instead of resolving its own", () => {
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });

    const { result } = renderHook(
      () =>
        useDesktopGitHubConnect({
          connectAction: GitHubConnectAction.Reconnect,
          returnTo: "/branches",
        }),
      { wrapper: connectWrapper(new QueryClient(), new QueryClient()) }
    );

    expect(result.current.connectTarget.action).toBe(
      GitHubConnectAction.Reconnect
    );
  });

  it("drops a settled refusal when the reader signs out", async () => {
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated, userId: "user-a" },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { openGitHubConnect: vi.fn(async () => ({ ok: false })) },
    });

    const { result, rerender } = renderHook(
      () => useDesktopGitHubConnect("/branches"),
      { wrapper: connectWrapper(new QueryClient(), new QueryClient()) }
    );
    await act(() => result.current.connectGitHub());
    expect(result.current.connectState).toBe(DesktopGitHubConnectState.Failed);

    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.SignedOut, userId: null },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });
    rerender();
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated, userId: "user-b" },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });
    rerender();

    expect(result.current.connectState).toBe(DesktopGitHubConnectState.Idle);
  });

  it("keeps the refusal that the sign-in leg's own account earned", async () => {
    const beginSignIn = vi.fn(() => {
      useDesktopAuthMock.mockReturnValue({
        state: { status: DesktopAuthStatus.Authenticated, userId: "user-b" },
        beginSignIn,
      });
      return Promise.resolve({ ok: true });
    });
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.SignedOut, userId: null },
      beginSignIn,
    });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { openGitHubConnect: vi.fn(async () => ({ ok: false })) },
    });

    const { result, rerender } = renderHook(
      () => useDesktopGitHubConnect("/branches"),
      { wrapper: connectWrapper(new QueryClient(), new QueryClient()) }
    );
    await act(() => result.current.connectGitHub());
    rerender();

    expect(result.current.connectState).toBe(DesktopGitHubConnectState.Failed);
  });

  it.each([
    [undefined, { returnTo: "/dashboard" }],
    [true, { returnTo: "/dashboard", returnToDesktop: true }],
  ])("returnToDesktop %s sends %j", async (returnToDesktop, expected) => {
    useDesktopAuthMock.mockReturnValue({
      state: { status: DesktopAuthStatus.Authenticated },
      beginSignIn: vi.fn(async () => ({ ok: true })),
    });
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { openGitHubConnect },
    });

    const { result } = renderHook(
      () =>
        useDesktopGitHubConnect({ returnTo: "/dashboard", returnToDesktop }),
      { wrapper: connectWrapper(new QueryClient(), new QueryClient()) }
    );
    await act(() => result.current.connectGitHub());

    expect(openGitHubConnect).toHaveBeenCalledWith(expected);
  });
});

function connectWrapper(appClient: QueryClient, branchesClient: QueryClient) {
  return ({ children }: Readonly<{ children: ReactNode }>) => (
    <QueryClientProvider client={appClient}>
      <BranchesDataSourceProvider
        dataSource={{ scope: "test" } as unknown as BranchesDataSource}
        queryClient={branchesClient}
      >
        {children}
      </BranchesDataSourceProvider>
    </QueryClientProvider>
  );
}
