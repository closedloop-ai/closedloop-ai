// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { resolvePendingOnboardingStep } from "@repo/api/src/types/onboarding-completion";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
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
  type OnboardingContext,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { settingsLocalSyncPolicyReady } from "@repo/api/src/types/settings-host-capabilities";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubConnectAction } from "../../../github/lib/github-connect-action";
import { GITHUB_CONNECT_PROMPT_COPY } from "../../../github/lib/github-connect-copy";
import { buildOnboardingContext } from "../../lib/guided-onboarding-fixtures";
import {
  requiresGitHubStep,
  resolvePostInvitePhase,
  transitionOnboarding,
} from "../../lib/onboarding-transitions";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";

const SKIP_NAME = "Skip for now";
const CONNECT_NAME =
  GITHUB_CONNECT_PROMPT_COPY[GitHubConnectAction.Connect].ctaLabel;
const GITHUB_DISCONNECTED = { connected: false } as const;
const CONTINUE_WITH_GITHUB = "Continue with GitHub";
const CONTINUE_WITH_GOOGLE = "Continue with Google";
const CREATE_WITH_EMAIL = "Create account with email";

const mockHostDeps = vi.hoisted(() => ({
  mutate: vi.fn(),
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

beforeEach(() => {
  vi.clearAllMocks();
  mockHostDeps.useGuidedOnboardingTransition.mockReturnValue({
    isPending: false,
    mutate: mockHostDeps.mutate,
  });
});

describe("ISS-11255: the GitHub step's Skip control", () => {
  it("survives on the initial Desktop run, whose only other exit is a grant", () => {
    showSnapshot(
      snapshotFor(initialDesktopGitHubState(), {
        accountProvider: AccountProvider.Google,
        accountStatus: AccountStatus.Established,
        githubConnected: false,
      })
    );

    renderHost({
      desktopMode: true,
      githubStatus: GITHUB_DISCONNECTED,
      host: OnboardingHost.Desktop,
    });

    expect(screen.getByRole("button", { name: CONNECT_NAME })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: SKIP_NAME }));

    expect(mockHostDeps.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        event: { type: OnboardingEvent.SkipGitHub },
      }),
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it("is absent once the step is resumed from the checklist, where Back leaves the flow", () => {
    showSnapshot(
      snapshotFor(resumedGitHubState(), {
        accountProvider: AccountProvider.Google,
        accountStatus: AccountStatus.Established,
        githubConnected: false,
      })
    );

    renderHost({
      desktopMode: true,
      githubStatus: GITHUB_DISCONNECTED,
      host: OnboardingHost.Desktop,
    });

    expect(screen.getByRole("button", { name: CONNECT_NAME })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: SKIP_NAME })).toBeNull();
  });

  it("is absent on a Web run resumed from the checklist too", () => {
    showSnapshot(
      snapshotFor(resumedGitHubState(), {
        accountProvider: AccountProvider.Google,
        accountStatus: AccountStatus.Established,
        githubConnected: false,
      })
    );

    renderHost({
      githubStatus: GITHUB_DISCONNECTED,
      host: OnboardingHost.Web,
    });

    expect(screen.getByRole("button", { name: CONNECT_NAME })).not.toBeNull();
    expect(screen.queryByRole("button", { name: SKIP_NAME })).toBeNull();
  });

  it("has no initial-run Web path to the GitHub step yet, which is what ISS-11254 changes", () => {
    const webContext = buildOnboardingContext({
      accountProvider: AccountProvider.Google,
      accountStatus: AccountStatus.Established,
      analysisStarted: true,
      githubConnected: false,
      host: OnboardingHost.Web,
      membership: OrganizationMembership.ExistingMember,
      organizationActive: KnownFlag.Yes,
      tourCompleted: true,
    });

    expect(requiresGitHubStep(webContext)).toBe(true);
    expect(
      resolvePostInvitePhase(
        { ...webAccountState(), phase: OnboardingPhase.InviteTeam },
        webContext
      )
    ).toBe(OnboardingPhase.DownloadDesktop);
  });
});

describe("ISS-11255 AC2: deferral survives through the checklist item", () => {
  it("re-enters the GitHub step from the card, and its Back leaves the flow", () => {
    const context = desktopGitHubContext();
    const skipped = transitionOnboarding(
      initialDesktopGitHubState(),
      { type: OnboardingEvent.SkipGitHub },
      context
    );
    expect(skipped.status).toBe("moved");
    if (skipped.status !== "moved") {
      return;
    }
    expect(skipped.state.phase).toBe(OnboardingPhase.DashboardAvailable);
    const ready = move(
      skipped.state,
      { type: OnboardingEvent.DashboardEntered },
      context
    );
    expect(ready.phase).toBe(OnboardingPhase.Ready);
    expect(resolvePendingOnboardingStep(context)).toBe(
      PendingOnboardingStep.ConnectGitHub
    );

    const resumed = move(
      ready,
      {
        step: PendingOnboardingStep.ConnectGitHub,
        type: OnboardingEvent.ResumePendingStep,
      },
      context
    );
    expect(resumed.phase).toBe(OnboardingPhase.ConnectGitHub);

    expect(move(resumed, { type: OnboardingEvent.Back }, context).phase).toBe(
      OnboardingPhase.DashboardAvailable
    );
  });
});

describe("ISS-11255: a history-less GitHub state is unreachable, not untested", () => {
  it("restores a history-less GitHub state to Welcome instead", () => {
    const restored = restoreOnboardingState(
      serializeOnboardingState({
        accountProvider: null,
        history: [],
        organizationEstablished: true,
        phase: OnboardingPhase.ConnectGitHub,
        resuming: false,
      }),
      OnboardingHost.Desktop
    );

    expect(restored.outcome).toBe(OnboardingRestoreOutcome.UnreachableState);
    expect(restored.state.phase).toBe(OnboardingPhase.Welcome);
    expect(restored.state.history).toEqual([]);
  });
});

describe("ISS-11256: the Account step's auth controls", () => {
  it("are not rendered to a signed-in reader whose snapshot still reports Skipped", () => {
    showSnapshot(
      snapshotFor(webAccountState(), {
        accountProvider: null,
        accountStatus: AccountStatus.Skipped,
      })
    );

    renderHost({
      account: { email: "reader@example.com", status: "signed-in" },
      host: OnboardingHost.Web,
    });

    expect(
      screen.queryByRole("button", { name: CONTINUE_WITH_GITHUB })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: CONTINUE_WITH_GOOGLE })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: CREATE_WITH_EMAIL })
    ).toBeNull();
    expect(screen.getByText("Account created")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(mockHostDeps.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        event: {
          provider: AccountProvider.Email,
          type: OnboardingEvent.AccountEstablished,
        },
      }),
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });

  it("still work for a host that wired onAccountSelect", () => {
    const onAccountSelect = vi.fn();
    showSnapshot(
      snapshotFor(webAccountState(), {
        accountProvider: null,
        accountStatus: AccountStatus.None,
      })
    );

    renderHost({
      desktopMode: true,
      host: OnboardingHost.Desktop,
      onAccountSelect,
    });

    fireEvent.click(screen.getByRole("button", { name: CONTINUE_WITH_GITHUB }));
    fireEvent.click(screen.getByRole("button", { name: CONTINUE_WITH_GOOGLE }));
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "reader@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: CREATE_WITH_EMAIL }));

    expect(onAccountSelect).toHaveBeenNthCalledWith(1, {
      event: {
        provider: AccountProvider.GitHub,
        type: OnboardingEvent.AccountEstablished,
      },
      method: "github",
    });
    expect(onAccountSelect).toHaveBeenNthCalledWith(2, {
      event: {
        provider: AccountProvider.Google,
        type: OnboardingEvent.AccountEstablished,
      },
      method: "google",
    });
    expect(onAccountSelect).toHaveBeenNthCalledWith(3, {
      email: "reader@example.com",
      event: {
        provider: AccountProvider.Email,
        type: OnboardingEvent.AccountEstablished,
      },
      method: "email",
    });
  });

  it("fall back to the host's completion path, which navigates without settling the run", () => {
    const onDashboardAvailable = vi.fn();
    showSnapshot(
      snapshotFor(webAccountState(), {
        accountProvider: null,
        accountStatus: AccountStatus.None,
      })
    );

    renderHost({ host: OnboardingHost.Web, onDashboardAvailable });

    fireEvent.click(screen.getByRole("button", { name: CONTINUE_WITH_GITHUB }));

    expect(onDashboardAvailable).toHaveBeenCalledTimes(1);
    expect(mockHostDeps.mutate).not.toHaveBeenCalled();
  });
});

function showSnapshot(snapshot: GuidedOnboardingSnapshot) {
  mockHostDeps.useGuidedOnboardingSnapshot.mockReturnValue({
    data: snapshot,
    isLoading: false,
  });
}

function renderHost(
  props: Partial<ComponentProps<typeof GuidedOnboardingDialogHost>>
) {
  return render(
    <GuidedOnboardingDialogHost
      analysisStarted={true}
      brand={<span>Closedloop.ai</span>}
      dashboardActive={false}
      desktopMode={false}
      host={OnboardingHost.Web}
      onBackFallback={vi.fn()}
      onDashboardAvailable={vi.fn()}
      organizationChosen
      organizationName="Example Organization"
      organizationSlug="example-organization"
      {...props}
    />
  );
}

function snapshotFor(
  state: OnboardingMachineState,
  context: Partial<GuidedOnboardingSnapshot["context"]>
): GuidedOnboardingSnapshot {
  return {
    attemptId: "attempt-1",
    context: {
      accountProvider: AccountProvider.Google,
      accountStatus: AccountStatus.Established,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.ExistingMember,
      organizationHasSyncedSessionData: KnownFlag.Yes,
      teamInvited: true,
      tourCompleted: false,
      ...context,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 5,
    state: serializeOnboardingState(state),
  };
}

function initialDesktopGitHubState(): OnboardingMachineState {
  const context = desktopGitHubContext();
  return walk(
    { ...initialState(), phase: OnboardingPhase.Welcome },
    [
      { type: OnboardingEvent.Start },
      { type: OnboardingEvent.ContinueFromDiscovery },
      {
        provider: AccountProvider.Google,
        type: OnboardingEvent.AccountEstablished,
      },
      { type: OnboardingEvent.ContinueFromSyncPolicy },
      { type: OnboardingEvent.SkipInvitations },
    ],
    context
  );
}

function resumedGitHubState(): OnboardingMachineState {
  return {
    accountProvider: AccountProvider.Google,
    history: [OnboardingPhase.DashboardAvailable],
    organizationEstablished: true,
    phase: OnboardingPhase.ConnectGitHub,
    resuming: true,
  };
}

function webAccountState(): OnboardingMachineState {
  return {
    accountProvider: null,
    history: [OnboardingPhase.Welcome],
    organizationEstablished: false,
    phase: OnboardingPhase.Account,
    resuming: false,
  };
}

function initialState(): OnboardingMachineState {
  return {
    accountProvider: null,
    history: [],
    organizationEstablished: false,
    phase: OnboardingPhase.Welcome,
    resuming: false,
  };
}

function walk(
  from: OnboardingMachineState,
  events: readonly Parameters<typeof transitionOnboarding>[1][],
  context: OnboardingContext
): OnboardingMachineState {
  let state = from;
  for (const event of events) {
    const result = transitionOnboarding(state, event, context);
    if (result.status !== "moved") {
      throw new Error(
        `walk stalled at ${state.phase} on ${event.type}: ${result.reason}`
      );
    }
    state = result.state;
  }
  if (state.phase !== OnboardingPhase.ConnectGitHub) {
    throw new Error(`walk ended at ${state.phase}, expected connect_github`);
  }
  return state;
}

function desktopGitHubContext(): OnboardingContext {
  return buildOnboardingContext({
    accountProvider: AccountProvider.Google,
    accountStatus: AccountStatus.Established,
    analysisStarted: true,
    githubConnected: false,
    host: OnboardingHost.Desktop,
    membership: OrganizationMembership.ExistingMember,
    organizationActive: KnownFlag.Yes,
    tourCompleted: true,
  });
}

function move(
  state: OnboardingMachineState,
  event: Parameters<typeof transitionOnboarding>[1],
  context: OnboardingContext
): OnboardingMachineState {
  const result = transitionOnboarding(state, event, context);
  if (result.status !== "moved") {
    throw new Error(`expected a move from ${state.phase}: ${result.reason}`);
  }
  return result.state;
}
