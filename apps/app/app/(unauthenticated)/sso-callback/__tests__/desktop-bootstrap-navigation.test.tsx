import { CLERK_SESSION_TASK_CHOOSE_ORGANIZATION } from "@repo/api/src/types/desktop-bootstrap";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import SignInPage from "../../sign-in/[[...sign-in]]/page";
import SignUpPage from "../../sign-up/[[...sign-up]]/page";
import SsoCallbackPage from "../page";

const mocks = vi.hoisted(() => ({
  run: null as DesktopBootstrapBrowserRun | null,
  isLoaded: true,
  task: null as string | null,
  handleRedirectCallback: vi.fn(),
  navigate: vi.fn(),
  postRaw: vi.fn(),
  redirectToDesktopLoopback: vi.fn(),
}));

vi.mock("@/lib/desktop-bootstrap-run", () => ({
  resolveDesktopBootstrapBrowserRun: async () => mocks.run,
}));
vi.mock("@/env", () => ({
  env: { NEXT_PUBLIC_APP_URL: "https://app.closedloop.ai" },
}));
vi.mock("@repo/auth/client", () => ({
  // The desktop hand-back looks for a pending invitation first (ISS-15004);
  // these suites hold none.
  useOrganizationList: (request?: unknown) => ({
    userInvitations: request
      ? { data: [], isError: false, isFetching: false, isLoading: false }
      : undefined,
  }),
  useSession: () => ({
    isLoaded: mocks.isLoaded,
    session: mocks.task
      ? {
          currentTask: { key: mocks.task },
          user: { id: "user-1", createdAt: new Date(1000) },
        }
      : null,
  }),
  AuthenticateWithRedirectCallback: () => {
    useEffect(() => {
      mocks.handleRedirectCallback();
    }, []);
    return <div data-testid="clerk-callback" />;
  },
}));
vi.mock("@repo/auth/components/sign-in", () => ({
  SignIn: () => <div data-testid="clerk-task">Sign in</div>,
}));
vi.mock("@repo/auth/components/sign-up", () => ({
  SignUp: () => <div data-testid="clerk-task">Sign up</div>,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ postRaw: mocks.postRaw }),
}));
vi.mock(
  "@repo/app/onboarding/lib/desktop-authorize-redirect",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/onboarding/lib/desktop-authorize-redirect")
    >()),
    redirectToDesktopLoopback: mocks.redirectToDesktopLoopback,
  })
);

const browserRun: DesktopBootstrapBrowserRun = {
  issuedAt: 1000,
  bootstrapSupported: true,
  codeChallenge: "challenge",
  codeChallengeMethod: "S256",
  gatewayId: "gateway",
  gatewayPublicKeyPem: "public-key",
  redirectUri: "http://127.0.0.1:49517/cb",
  state: "state",
};
const mintResult = {
  code: "bootstrap-code",
  expiresAt: "2026-10-14T12:01:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.run = browserRun;
  mocks.task = null;
  mocks.isLoaded = true;
  mocks.postRaw.mockResolvedValue(mintResult);
  mocks.navigate.mockResolvedValue(undefined);
  mocks.handleRedirectCallback.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null)));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SSO callback bootstrap navigation", () => {
  it.each([
    { name: "sign-in", page: SignInPage },
    { name: "sign-up", page: SignUpPage },
  ])(
    "mints once after Clerk reaches $name with a new pending task",
    async ({ page }) => {
      const callbackNavigation = deferred<void>();
      const mint = deferred<typeof mintResult>();
      mocks.handleRedirectCallback.mockImplementation(async () => {
        await callbackNavigation.promise;
        await mocks.navigate();
      });
      mocks.postRaw.mockReturnValue(mint.promise);
      const queryClient = new QueryClient();
      const wrap = (children: ReactNode) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      );
      const view = render(wrap(await callbackPage()));
      await waitFor(() =>
        expect(mocks.handleRedirectCallback).toHaveBeenCalledTimes(1)
      );

      mocks.task = CLERK_SESSION_TASK_CHOOSE_ORGANIZATION;
      await act(async () => view.rerender(wrap(await callbackPage())));
      const beforeNavigation = {
        callbackVisible: screen.queryByTestId("clerk-callback") !== null,
        mintCount: mocks.postRaw.mock.calls.length,
      };

      mocks.navigate.mockImplementation(async () => {
        view.rerender(wrap(await page()));
      });
      await act(async () => callbackNavigation.resolve());
      await waitFor(() => expect(mocks.postRaw).toHaveBeenCalled());
      expect(mocks.navigate).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("clerk-task")).not.toBeInTheDocument();
      expect(mocks.redirectToDesktopLoopback).not.toHaveBeenCalled();

      await act(async () => mint.resolve(mintResult));
      await waitFor(() =>
        expect(mocks.redirectToDesktopLoopback).toHaveBeenCalledExactlyOnceWith(
          "http://127.0.0.1:49517/cb?code=bootstrap-code&state=state&account_created=1&desktop_bootstrap=1"
        )
      );
      expect(mocks.postRaw).toHaveBeenCalledTimes(1);
      expect(beforeNavigation).toEqual({ callbackVisible: true, mintCount: 0 });
      expect(globalThis.fetch).toHaveBeenCalledExactlyOnceWith(
        "/api/desktop/authorize-run",
        expect.objectContaining({ method: "DELETE" })
      );
    }
  );

  it.each([false, true])(
    "hands back a pending session after initial loading=%s without starting a callback",
    async (loading) => {
      mocks.isLoaded = !loading;
      mocks.task = CLERK_SESSION_TASK_CHOOSE_ORGANIZATION;
      const queryClient = new QueryClient();
      const wrap = (children: ReactNode) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      );
      const view = render(wrap(await callbackPage()));
      expect(mocks.handleRedirectCallback).not.toHaveBeenCalled();
      if (loading) {
        expect(mocks.postRaw).not.toHaveBeenCalled();
        mocks.isLoaded = true;
        view.rerender(wrap(await callbackPage()));
      }
      await waitFor(() =>
        expect(mocks.redirectToDesktopLoopback).toHaveBeenCalledTimes(1)
      );
      expect(mocks.postRaw).toHaveBeenCalledTimes(1);
      expect(mocks.handleRedirectCallback).not.toHaveBeenCalled();
    }
  );

  it.each([
    { name: "ordinary web", run: null },
    {
      name: "older Desktop",
      run: { ...browserRun, bootstrapSupported: false },
    },
    { name: "another account's run", run: { ...browserRun, userId: "user-2" } },
  ])("preserves Clerk navigation for $name", async ({ run }) => {
    mocks.run = run;
    mocks.task = CLERK_SESSION_TASK_CHOOSE_ORGANIZATION;
    mocks.handleRedirectCallback.mockImplementation(() => mocks.navigate());
    render(await callbackPage());

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("clerk-callback")).toBeInTheDocument();
    expect(mocks.postRaw).not.toHaveBeenCalled();
    expect(mocks.redirectToDesktopLoopback).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

function callbackPage() {
  return SsoCallbackPage({ searchParams: Promise.resolve({}) });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
