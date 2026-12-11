// @vitest-environment jsdom

import type { OnboardingStatus } from "@repo/api/src/types/onboarding";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import { useOnboardingStatus } from "@repo/app/onboarding/hooks/use-onboarding";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { WebGuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  navigate: vi.fn(),
  pathListeners: new Set<() => void>(),
  pathname: "",
  replace: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.apiGet, post: mocks.apiPost }),
}));

vi.mock("@repo/auth/client", () => ({
  useClerk: () => ({ signOut: vi.fn(() => Promise.resolve()) }),
  useOrganization: () => ({ organization: { name: "Acme" } }),
  useOrganizationList: () => ({
    createOrganization: vi.fn(),
    setActive: vi.fn(),
  }),
  useUser: () => ({
    user: {
      emailAddresses: [],
      primaryEmailAddress: { emailAddress: "ada@example.test" },
    },
  }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: mocks.navigate, replace: mocks.replace }),
}));

vi.mock("@repo/navigation/use-path", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    mocks.pathListeners.add(listener);
    return () => mocks.pathListeners.delete(listener);
  };
  return {
    usePath: () => useSyncExternalStore(subscribe, () => mocks.pathname),
  };
});

vi.mock("@repo/app/github/hooks/use-github-integration", () => ({
  useGitHubIntegrationStatus: () => ({ data: null }),
}));

vi.mock("@/hooks/use-github-authorize-href", () => ({
  useGitHubAuthorizeHref: () => "/github/connect",
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useNavOrgSlug: () => "acme",
}));

vi.mock("@repo/app/onboarding/hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: IDLE_INVITE_OUTCOME,
  }),
}));

vi.mock(
  "@repo/app/onboarding/hooks/use-onboarding-organization-members",
  () => ({
    useOnboardingOrganizationMembers: () => UNKNOWN_ORGANIZATION_MEMBERS,
  })
);

vi.mock("@repo/app/shared/settings-host/use-local-sync-policy", () => ({
  useLocalSyncPolicy: () => ({
    isWriting: false,
    state: { status: "loading" },
    supported: false,
    write: vi.fn(),
    writeOutcome: null,
  }),
}));

vi.mock("@repo/app/onboarding/hooks/use-detected-desktop-os", async () => {
  const { DesktopOs } = await import(
    "@repo/app/onboarding/lib/desktop-platform-availability"
  );
  return { useDetectedDesktopOs: () => DesktopOs.Mac };
});

const DESKTOP_AUTHORIZE_PATH = "/acme/settings/integrations/desktop/authorize";
const DASHBOARD_PATH = "/acme/dashboard";
const SESSIONS_PATH = "/acme/sessions";
const STATUS_PATH = "/onboarding";
const SNAPSHOT_PATH_PREFIX = "/onboarding/guided/snapshot";
const FINAL_STEP_REVISION = 5;
const POST_INSTALL_CONTINUE_NAME = "Continue";

function status(wizardCompleted: boolean): OnboardingStatus {
  return { checklist: [], checklistDismissed: false, wizardCompleted };
}

function webSnapshot(
  phase: OnboardingPhase,
  history: OnboardingPhase[],
  revision: number
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: AccountProvider.GitHub,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: true,
      membership: OrganizationMembership.FirstUser,
      // Satisfies the first user's session-synced hold on the download step
      // (ISS-14953); this suite asserts where Continue lands, not the hold.
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision,
    state: serializeOnboardingState({
      accountProvider: AccountProvider.GitHub,
      history,
      organizationEstablished: true,
      phase,
      resuming: false,
    }),
  };
}

const RUN_BEFORE_LAST_STEP = [
  OnboardingPhase.Welcome,
  OnboardingPhase.CreateOrganization,
  OnboardingPhase.InviteTeam,
];

const finalStepSnapshot = webSnapshot(
  OnboardingPhase.DownloadDesktop,
  RUN_BEFORE_LAST_STEP,
  FINAL_STEP_REVISION
);

const dashboardSnapshot = webSnapshot(
  OnboardingPhase.DashboardAvailable,
  [...RUN_BEFORE_LAST_STEP, OnboardingPhase.DownloadDesktop],
  FINAL_STEP_REVISION + 1
);

function Shell() {
  return (
    <>
      <WebGuidedOnboardingDialogHost />
      <StatusReader />
    </>
  );
}

function StatusReader() {
  useOnboardingStatus();
  return <div>content region</div>;
}

function renderShell() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (
    <QueryClientProvider client={queryClient}>
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({
          isLoaded: true,
          orgId: "org-a",
          userId: "user-a",
        })}
      >
        <Shell />
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
  render(tree, { wrapper: WebFeatureFlagProvider });
}

function statusReads() {
  return mocks.apiGet.mock.calls.filter(([path]) => path === STATUS_PATH);
}

describe("Desktop-originated web onboarding — last step to next destination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pathname = SESSIONS_PATH;
    let finished = false;
    mocks.apiGet.mockImplementation((path: string) => {
      if (path.startsWith(SNAPSHOT_PATH_PREFIX)) {
        return Promise.resolve(
          finished ? dashboardSnapshot : finalStepSnapshot
        );
      }
      if (path === STATUS_PATH) {
        return Promise.resolve(status(finished));
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    mocks.apiPost.mockImplementation(() => {
      finished = true;
      return Promise.resolve(dashboardSnapshot);
    });
    mocks.navigate.mockImplementation((href: string) => {
      mocks.pathname = href;
      for (const listener of mocks.pathListeners) {
        listener();
      }
    });
  });

  it("lands on the Dashboard and re-reads the status the run left incomplete", async () => {
    renderShell();

    expect(await screen.findByText("content region")).toBeInTheDocument();
    await waitFor(() => expect(statusReads()).toHaveLength(1));
    const takeover = await screen.findByRole("dialog");
    fireEvent.click(
      within(takeover).getByRole("button", {
        name: POST_INSTALL_CONTINUE_NAME,
      })
    );

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(DASHBOARD_PATH)
    );
    await waitFor(() => expect(statusReads()).toHaveLength(2));
    expect(await screen.findByText("content region")).toBeInTheDocument();
  });

  it("leaves the desktop authorize route to the consent page", async () => {
    mocks.pathname = DESKTOP_AUTHORIZE_PATH;

    renderShell();

    expect(await screen.findByText("content region")).toBeInTheDocument();
    await waitFor(() => expect(statusReads()).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
