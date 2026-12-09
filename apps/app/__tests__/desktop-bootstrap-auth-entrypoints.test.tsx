import {
  DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import { CLERK_SESSION_TASK_CHOOSE_ORGANIZATION } from "@repo/api/src/types/desktop-bootstrap";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import ConnectPage from "../app/(unauthenticated)/connect/github/page";
import SignInPage from "../app/(unauthenticated)/sign-in/[[...sign-in]]/page";
import SignUpPage from "../app/(unauthenticated)/sign-up/[[...sign-up]]/page";
import SsoCallbackPage from "../app/(unauthenticated)/sso-callback/page";

const bootstrap = vi.hoisted(() => ({
  run: null as DesktopBootstrapBrowserRun | null,
  task: null as string | null,
  mutate: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("@/lib/desktop-bootstrap-run", () => ({
  resolveDesktopBootstrapBrowserRun: async () => bootstrap.run,
}));
vi.mock("@repo/auth/client", () => ({
  useOrganizationList: () => ({ userInvitations: { data: [] } }),
  useSession: () => ({
    isLoaded: true,
    session: {
      currentTask: bootstrap.task ? { key: bootstrap.task } : null,
      user: { id: "user-1", createdAt: new Date(1000) },
    },
  }),
}));
vi.mock("@repo/app/onboarding/hooks/use-desktop-bootstrap-authorize", () => ({
  useDesktopBootstrapAuthorize: () => ({
    mutate: bootstrap.mutate,
    reset: bootstrap.reset,
    isError: false,
  }),
}));
vi.mock("@repo/auth/components/sign-in", () => ({
  SignIn: () => <div data-testid="auth-entry">Sign in</div>,
}));
vi.mock("@repo/auth/components/sign-up", () => ({
  SignUp: () => <div data-testid="auth-entry">Sign up</div>,
}));
vi.mock(
  "../app/(unauthenticated)/connect/github/github-connect-redirect-client",
  () => ({
    GitHubConnectRedirectClient: () => (
      <div data-testid="auth-entry">Connect</div>
    ),
  })
);
vi.mock("../app/(unauthenticated)/sso-callback/sso-callback-client", () => ({
  SsoCallbackClient: () => <div data-testid="auth-entry">Callback</div>,
}));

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

const entries = [
  { name: "sign-in", page: () => SignInPage() },
  { name: "sign-up", page: () => SignUpPage() },
  {
    name: "email connect sign-in",
    page: () =>
      ConnectPage({
        searchParams: Promise.resolve({
          provider: DesktopSignInMethod.Email,
          framing: DesktopSignInFraming.SignIn,
        }),
      }),
  },
  {
    name: "email connect sign-up",
    page: () =>
      ConnectPage({
        searchParams: Promise.resolve({
          provider: DesktopSignInMethod.Email,
          framing: DesktopSignInFraming.SignUp,
        }),
      }),
  },
  {
    name: "social connect",
    page: () =>
      ConnectPage({
        searchParams: Promise.resolve({
          provider: DesktopSignInMethod.Google,
        }),
      }),
  },
  {
    name: "SSO callback",
    page: () => SsoCallbackPage({ searchParams: Promise.resolve({}) }),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  bootstrap.run = browserRun;
  bootstrap.task = null;
});

describe.each(entries)("Desktop bootstrap at $name", ({ name, page }) => {
  it("hands back the pending organization task through its auth entry", async () => {
    const view = render(await page());
    expect(await screen.findByTestId("auth-entry")).toBeDefined();
    expect(bootstrap.mutate).not.toHaveBeenCalled();

    bootstrap.task = CLERK_SESSION_TASK_CHOOSE_ORGANIZATION;
    view.rerender(await page());

    if (name === "SSO callback") {
      expect(screen.getByTestId("auth-entry")).toBeDefined();
      expect(bootstrap.mutate).not.toHaveBeenCalled();
      view.rerender(await SignInPage());
    }

    expect(screen.queryByTestId("auth-entry")).toBeNull();
    await waitFor(() =>
      expect(bootstrap.mutate).toHaveBeenCalledExactlyOnceWith(
        {
          codeChallenge: browserRun.codeChallenge,
          codeChallengeMethod: browserRun.codeChallengeMethod,
          gatewayId: browserRun.gatewayId,
          gatewayPublicKeyPem: browserRun.gatewayPublicKeyPem,
          redirectUri: browserRun.redirectUri,
          webAppOrigin: globalThis.location.origin,
        },
        expect.objectContaining({ onSuccess: expect.any(Function) })
      )
    );
  });

  it.each([
    { name: "ordinary web signup", run: null },
    {
      name: "an older Desktop",
      run: { ...browserRun, bootstrapSupported: false },
    },
  ])("preserves the organization task for $name", async ({ run }) => {
    bootstrap.run = run;
    bootstrap.task = CLERK_SESSION_TASK_CHOOSE_ORGANIZATION;

    render(await page());

    expect(await screen.findByTestId("auth-entry")).toBeDefined();
    expect(bootstrap.mutate).not.toHaveBeenCalled();
  });
});
