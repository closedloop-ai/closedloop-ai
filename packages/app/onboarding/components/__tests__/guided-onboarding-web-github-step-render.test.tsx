// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { settingsLocalSyncPolicyReady } from "@repo/api/src/types/settings-host-capabilities";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GuidedOnboardingTransitionInput } from "../../hooks/use-guided-onboarding";
import { transitionOnboarding } from "../../lib/onboarding-transitions";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const mockHostDeps = vi.hoisted(() => ({
  useGuidedOnboardingSnapshot: vi.fn(),
  useGuidedOnboardingTransition: vi.fn(),
}));

vi.mock("../../../compute/hooks/use-compute-targets", () => ({
  useComputeTargets: () => ({ data: undefined }),
}));

vi.mock("../../hooks/use-guided-onboarding", () => ({
  useGuidedOnboardingSnapshot: mockHostDeps.useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition: mockHostDeps.useGuidedOnboardingTransition,
}));

vi.mock("../../hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: IDLE_INVITE_OUTCOME,
  }),
}));

vi.mock("../../hooks/use-onboarding-organization-members", () => ({
  useOnboardingOrganizationMembers: () => UNKNOWN_ORGANIZATION_MEMBERS,
}));

vi.mock("../../../shared/settings-host/use-local-sync-policy", () => ({
  useLocalSyncPolicy: () => ({
    isWriting: false,
    state: {
      projection: settingsLocalSyncPolicyReady(DataSyncLevel.Full, false),
      status: "settled",
    },
    supported: true,
    write: vi.fn(),
    writeOutcome: null,
  }),
}));

const INSTALL_NAME = /Download .* Desktop App/;
const DOWNLOAD_HEADING = "Bring Closedloop to your desktop";
const DISCONNECTED_GITHUB_STATUS: GitHubIntegrationStatus = {
  connected: false,
  githubDataConnection: {
    connected: false,
    oauthRequiredReasons: [],
    sources: [],
  },
};
const CONNECT_GITHUB_HEADING = "Connect GitHub";

let currentSnapshot: GuidedOnboardingSnapshot | null = null;
let notify: (() => void) | null = null;

function applyRealTransition({
  event,
  snapshot: posted,
}: GuidedOnboardingTransitionInput): void {
  const restored = restoreOnboardingState(posted.state, OnboardingHost.Web);
  const result = transitionOnboarding(restored.state, event, {
    ...posted.context,
    analysisStarted: true,
    host: OnboardingHost.Web,
    organizationActive: KnownFlag.Yes,
    syncConsentRecorded: KnownFlag.Unknown,
  });
  if (result.status !== "moved") {
    throw new Error(`the machine rejected ${event.type}: ${result.reason}`);
  }
  currentSnapshot = {
    ...posted,
    revision: posted.revision + 1,
    state: serializeOnboardingState(result.state),
  };
  notify?.();
}

beforeEach(() => {
  vi.clearAllMocks();
  currentSnapshot = null;
  notify = null;
  mockHostDeps.useGuidedOnboardingSnapshot.mockImplementation(() => ({
    data: currentSnapshot ?? undefined,
    isLoading: false,
  }));
  mockHostDeps.useGuidedOnboardingTransition.mockImplementation(() => ({
    isPending: false,
    mutate: applyRealTransition,
  }));
});

describe("the initial Web run's download gate, rendered", () => {
  it("draws the GitHub step for a Google signup that declines the installer", () => {
    renderWebRun(AccountProvider.Google);

    expect(
      screen.getByRole("heading", { name: DOWNLOAD_HEADING })
    ).not.toBeNull();

    takeInstaller();

    expect(
      screen.getByRole("heading", { name: CONNECT_GITHUB_HEADING })
    ).not.toBeNull();
    expect(
      screen.queryByRole("heading", { name: DOWNLOAD_HEADING })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(
      screen.queryByRole("heading", { name: CONNECT_GITHUB_HEADING })
    ).toBeNull();
    expect(currentSnapshot?.context.githubConnected).toBe(false);
  });

  it("sends a GitHub signup straight past it, on the same locator", () => {
    renderWebRun(AccountProvider.GitHub);

    expect(
      screen.getByRole("heading", { name: DOWNLOAD_HEADING })
    ).not.toBeNull();

    takeInstaller();

    expect(
      screen.queryByRole("heading", { name: CONNECT_GITHUB_HEADING })
    ).toBeNull();
  });
});

function renderWebRun(provider: AccountProvider) {
  currentSnapshot = downloadGateSnapshot(provider);
  return render(<WebRunHarness />);
}

function WebRunHarness() {
  const [, bump] = useReducer((tick: number) => tick + 1, 0);
  useEffect(() => {
    notify = bump;
    return () => {
      notify = null;
    };
  }, []);

  return (
    <GuidedOnboardingDialogHost
      analysisStarted={true}
      brand={<span>Closedloop.ai</span>}
      dashboardActive={false}
      desktopMode={false}
      githubStatus={DISCONNECTED_GITHUB_STATUS}
      host={OnboardingHost.Web}
      onBackFallback={vi.fn()}
      onDashboardAvailable={vi.fn()}
      organizationChosen
      organizationName="Example Organization"
      organizationSlug="example-organization"
    />
  );
}

function takeInstaller() {
  const [install] = screen.getAllByRole("link", { name: INSTALL_NAME });
  if (!install) {
    throw new Error("Expected an installer link on the download gate");
  }
  install.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(install);
}

function downloadGateSnapshot(
  provider: AccountProvider
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-web-github-step",
    context: {
      accountProvider: provider,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: false,
      githubConnected: provider === AccountProvider.GitHub,
      membership: OrganizationMembership.ExistingMember,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 4,
    state: serializeOnboardingState({
      accountProvider: provider,
      history: [
        OnboardingPhase.Welcome,
        OnboardingPhase.Account,
        OnboardingPhase.ChooseOrganization,
        OnboardingPhase.InviteTeam,
      ],
      organizationEstablished: true,
      phase: OnboardingPhase.DownloadDesktop,
      resuming: false,
    }),
  };
}
