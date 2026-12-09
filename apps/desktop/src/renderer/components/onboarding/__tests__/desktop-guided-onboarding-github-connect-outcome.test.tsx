// @vitest-environment jsdom

import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import { GitHubDataConnectionSource } from "@repo/api/src/types/github";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_PROMPT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectFailureMessage,
} from "../../../shared-branches/desktop-github-connect-copy";
import { DesktopGitHubConnectState } from "../../branches/use-desktop-github-connect";
import { desktopGuestGuidedOnboardingStorageKey } from "../../dashboard/dashboard-storage-keys";
import { DesktopGuidedOnboardingDialogHost } from "../desktop-guided-onboarding-dialog-host";

const fixtures = vi.hoisted(() => ({
  authStatus: "authenticated",
  beginSignIn: vi.fn(),
  githubStatus: null as GitHubIntegrationStatus | null,
  openGitHubConnect: vi.fn(),
  snapshot: null as unknown,
}));

vi.mock("../../../startup-readiness/use-startup-readiness", () => ({
  useStartupReadiness: () => ({ active: false }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("@repo/navigation/use-path", () => ({ usePath: () => "/dashboard" }));

vi.mock("@repo/app/onboarding/hooks/use-guided-onboarding", () => ({
  useGuidedOnboardingSnapshot: () => ({
    data: fixtures.snapshot,
    isLoading: false,
  }),
  useGuidedOnboardingTransition: () => ({ isPending: false, mutate: vi.fn() }),
}));

vi.mock("@repo/app/onboarding/hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: { status: "idle" },
  }),
}));

vi.mock(
  "@repo/app/onboarding/hooks/use-onboarding-organization-members",
  () => ({
    useOnboardingOrganizationMembers: () => ({ status: "unknown" }),
  })
);

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: vi.fn(), post: vi.fn() }),
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    beginSignIn: fixtures.beginSignIn,
    signOut: vi.fn(() => Promise.resolve()),
    state: {
      organizationId: "org_acme",
      status: fixtures.authStatus,
      userId: "user_1",
    },
  }),
}));

vi.mock("../../../shared-agent-sessions/use-desktop-identity", () => ({
  useDesktopIdentity: () => ({
    identity: {
      email: "ada@example.com",
      organizationId: "org_acme",
      organizationName: "Acme Engineering",
      organizationSlug: "acme",
      userId: "user_1",
    },
  }),
}));

vi.mock("../../../shared-branches/desktop-github-integration-status", () => ({
  useDesktopGitHubIntegrationStatus: () => fixtures.githubStatus,
}));

vi.mock("../../../hooks/use-onboarding-session-discovery", () => ({
  useOnboardingSessionDiscovery: () => ({
    discovery: { status: "unknown" },
    progress: { status: "unknown" },
    settled: true,
    started: true,
  }),
}));

vi.mock("../use-sync-consent-record", () => ({
  useDeviceSyncConsentRecord: () => ({
    record: { bound: true, organizationId: "org_acme", tier: "full" },
  }),
}));

const CONNECT_CTA_LABEL =
  GITHUB_CONNECT_PROMPT_COPY[GitHubConnectAction.Connect].ctaLabel;
const FAILED_MESSAGE = desktopGitHubConnectFailureMessage(
  DesktopGitHubConnectState.Failed,
  DesktopGitHubConnectSurface.Panel
);
const SIGN_IN_REQUIRED_MESSAGE = desktopGitHubConnectFailureMessage(
  DesktopGitHubConnectState.SignInRequired,
  DesktopGitHubConnectSurface.Panel
);

const DISCONNECTED_STATUS: GitHubIntegrationStatus = {
  connected: false,
  githubDataConnection: {
    connected: false,
    oauthRequiredReasons: [],
    sources: [],
  },
};

const CONNECTED_STATUS: GitHubIntegrationStatus = {
  connected: false,
  githubDataConnection: {
    connected: true,
    oauthRequiredReasons: [],
    sources: [GitHubDataConnectionSource.UserOAuth],
  },
};

let originalDesktopApi: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  originalDesktopApi = Object.getOwnPropertyDescriptor(window, "desktopApi");
  fixtures.authStatus = DesktopAuthStatus.Authenticated;
  fixtures.beginSignIn = vi.fn(async () => ({ ok: true }));
  fixtures.githubStatus = DISCONNECTED_STATUS;
  fixtures.openGitHubConnect = vi.fn(async () => ({
    ok: true,
    url: "https://app.example.com/connect/github/link",
  }));
  fixtures.snapshot = googleAccountSnapshot();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      get openGitHubConnect() {
        return fixtures.openGitHubConnect;
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("desktop onboarding Connect GitHub outcome (ISS-10990)", () => {
  it("opens the connect flow for a Google-authenticated reader with no GitHub grant", async () => {
    renderHost();

    fireEvent.click(
      await screen.findByRole("button", { name: CONNECT_CTA_LABEL })
    );

    await waitFor(() => expect(fixtures.openGitHubConnect).toHaveBeenCalled());
    expect(fixtures.openGitHubConnect.mock.calls[0][0]).toEqual({
      returnTo: "/dashboard",
      returnToDesktop: true,
    });
    expect(fixtures.beginSignIn).not.toHaveBeenCalled();
  });

  it("renders a visible failure beside the retry when the handoff cannot be opened", async () => {
    fixtures.openGitHubConnect = vi.fn(async () => ({
      ok: false,
      reason: "open_failed",
    }));
    renderHost();

    fireEvent.click(
      await screen.findByRole("button", { name: CONNECT_CTA_LABEL })
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(FAILED_MESSAGE);
    expect(
      screen.getByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeTruthy();
  });

  it("renders a visible failure when the connect IPC rejects outright", async () => {
    fixtures.openGitHubConnect = vi.fn(() =>
      Promise.reject(new Error("bridge is gone"))
    );
    renderHost();

    fireEvent.click(
      await screen.findByRole("button", { name: CONNECT_CTA_LABEL })
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(FAILED_MESSAGE);
  });

  it("reports no failure on a handoff that opened", async () => {
    renderHost();

    fireEvent.click(
      await screen.findByRole("button", { name: CONNECT_CTA_LABEL })
    );

    await waitFor(() => expect(fixtures.openGitHubConnect).toHaveBeenCalled());
    expect(
      screen.getByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the sign-up failure when the session leg never completes", async () => {
    fixtures.authStatus = DesktopAuthStatus.SignedOut;
    fixtures.beginSignIn = vi.fn(async () => ({ ok: false }));
    stubLocalStorage();
    localStorage.setItem(
      desktopGuestGuidedOnboardingStorageKey,
      JSON.stringify({ revision: 3, state: googleAccountSnapshot().state })
    );
    renderHost();

    fireEvent.click(
      await screen.findByRole("button", { name: CONNECT_CTA_LABEL })
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(SIGN_IN_REQUIRED_MESSAGE);
    expect(alert.textContent).not.toBe(FAILED_MESSAGE);
    expect(fixtures.openGitHubConnect).not.toHaveBeenCalled();
  });

  it("offers no connect prompt once the reader's own grant is live", async () => {
    fixtures.githubStatus = CONNECTED_STATUS;
    renderHost();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "GitHub connected",
      })
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeNull();
  });
});

function renderHost() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DesktopGuidedOnboardingDialogHost />
    </QueryClientProvider>
  );
}

function googleAccountSnapshot(): GuidedOnboardingSnapshot {
  const phase = OnboardingPhase.ConnectGitHub;
  return {
    attemptId: null,
    context: {
      accountProvider: AccountProvider.Google,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.ExistingMember,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: true,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 3,
    state: serializeOnboardingState({
      ...createInitialOnboardingState(),
      history: [
        OnboardingPhase.Welcome,
        OnboardingPhase.SyncPolicy,
        OnboardingPhase.SessionDiscovery,
        OnboardingPhase.Account,
        OnboardingPhase.ChooseOrganization,
        OnboardingPhase.InviteTeam,
        OnboardingPhase.DashboardAvailable,
      ],
      phase,
    }),
  };
}
