// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { OnboardingAccountMode } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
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
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { settingsLocalSyncPolicyReady } from "@repo/api/src/types/settings-host-capabilities";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "../guided-onboarding-dialog-host";
import { DESKTOP_WELCOME_CTA_LABEL } from "../guided-onboarding-welcome-copy";

const mockHostDeps = vi.hoisted(() => ({
  inviteTeam: vi.fn(),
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
    invite: mockHostDeps.inviteTeam,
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

const RUNNING_STARTUP_OVERRIDE = {
  active: true,
  analyzed: 2,
  counterUnit: "source files",
  found: 5,
  label: "Processing agent history",
  percent: 40,
  progressLabel: "Agent history source files processed",
};

const WELCOME_HEADING = "Discover how you (and your team) build with AI.";

beforeEach(() => {
  vi.clearAllMocks();
  mockHostDeps.useGuidedOnboardingSnapshot.mockReturnValue({
    data: undefined,
    isLoading: false,
  });
  mockHostDeps.useGuidedOnboardingTransition.mockReturnValue({
    isPending: false,
    mutate: mockHostDeps.mutate,
  });
});

describe("GuidedOnboardingDialogHost guest run", () => {
  it("opens the welcome step from a supplied run when the server has no snapshot", () => {
    renderHost({ run: guestRun() });

    expect(screen.getByRole("heading", { name: WELCOME_HEADING })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    ).toBeTruthy();
  });

  it("stays closed on the same absent server read when no run is supplied", () => {
    renderHost();

    expect(screen.queryByRole("heading", { name: WELCOME_HEADING })).toBeNull();
  });

  it("reports the takeover open while a blocking phase holds the modal up", () => {
    const onOpenChange = vi.fn();

    renderHost({ onOpenChange, run: guestRun() });

    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });

  it("reports the takeover closed when no run holds the modal up", () => {
    const onOpenChange = vi.fn();

    renderHost({ onOpenChange });

    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("reports the takeover closed when the host goes away", () => {
    const onOpenChange = vi.fn();
    const { unmount } = renderHost({ onOpenChange, run: guestRun() });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    unmount();

    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("renders the startup override when no onboarding dialog is open", () => {
    renderHost({
      analysisBannerOverride: RUNNING_STARTUP_OVERRIDE,
      onAnalysisBannerHeightChange: vi.fn(),
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Processing agent history")).toBeTruthy();
    expect(screen.getByText("2 / 5 source files")).toBeTruthy();
    expect(
      screen
        .getByRole("progressbar", {
          name: "Agent history source files processed",
        })
        .getAttribute("aria-valuenow")
    ).toBe("40");
  });

  it.each([OnboardingPhase.Welcome, OnboardingPhase.SessionDiscovery])(
    "suppresses the startup override on %s",
    (phase) => {
      renderHost({
        analysisBannerOverride: RUNNING_STARTUP_OVERRIDE,
        onAnalysisBannerHeightChange: vi.fn(),
        run: guestRun(phase),
      });

      expect(screen.queryByText("Processing agent history")).toBeNull();
      expect(screen.queryByText("2 / 5 source files")).toBeNull();
      expect(
        screen.queryByRole("progressbar", {
          name: "Agent history source files processed",
        })
      ).toBeNull();
    }
  );

  it("renders the startup override after Continue leaves discovery", () => {
    renderHost({
      analysisBannerOverride: RUNNING_STARTUP_OVERRIDE,
      onAnalysisBannerHeightChange: vi.fn(),
      run: guestRun(OnboardingPhase.Account),
    });

    expect(screen.getByText("Processing agent history")).toBeTruthy();
    expect(screen.getByText("2 / 5 source files")).toBeTruthy();
  });

  it.each([
    { history: [OnboardingPhase.Welcome], visible: false },
    {
      history: [
        OnboardingPhase.Welcome,
        OnboardingPhase.SessionDiscovery,
        OnboardingPhase.Account,
        OnboardingPhase.CreateOrganization,
      ],
      visible: true,
    },
  ])(
    "uses Discovery advancement for sync progress: $visible",
    ({ history, visible }) => {
      renderHost({
        analysisBannerOverride: RUNNING_STARTUP_OVERRIDE,
        onAnalysisBannerHeightChange: vi.fn(),
        run: runAt(OnboardingPhase.SyncPolicy, history),
      });

      expect(screen.queryByText("Processing agent history") !== null).toBe(
        visible
      );
    }
  );

  it("does not report agreement for a Start press the run has not taken", () => {
    const onAnalysisAgreed = vi.fn();
    const run = guestRun();
    renderHost({ onAnalysisAgreed, run });

    fireEvent.click(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    );

    expect(run.postTransition).toHaveBeenCalledWith(run.snapshot, {
      type: OnboardingEvent.Start,
    });
    expect(onAnalysisAgreed).not.toHaveBeenCalled();
  });

  it("reports agreement once the run has left Welcome through Start", () => {
    const onAnalysisAgreed = vi.fn();
    const view = renderHost({ onAnalysisAgreed, run: guestRun() });
    expect(onAnalysisAgreed).not.toHaveBeenCalled();

    view.rerender(
      <GuidedOnboardingDialogHost
        {...hostProps({
          onAnalysisAgreed,
          run: guestRun(OnboardingPhase.SessionDiscovery),
        })}
      />
    );

    expect(onAnalysisAgreed).toHaveBeenCalledTimes(1);
  });

  it("reports agreement for an ISS-10624-order run restored at the sync step", () => {
    const onAnalysisAgreed = vi.fn();
    renderHost({
      onAnalysisAgreed,
      run: runAt(OnboardingPhase.SyncPolicy, [OnboardingPhase.Welcome]),
    });

    expect(onAnalysisAgreed).toHaveBeenCalledTimes(1);
  });

  it("does not report agreement for a settled run that never passed Welcome here", () => {
    const onAnalysisAgreed = vi.fn();
    renderHost({
      onAnalysisAgreed,
      run: runAt(OnboardingPhase.Ready, [OnboardingPhase.DashboardAvailable]),
    });

    expect(onAnalysisAgreed).not.toHaveBeenCalled();
  });

  it("does not report agreement for a run another device already finished", () => {
    const onAnalysisAgreed = vi.fn();
    renderHost({
      onAnalysisAgreed,
      run: runAt(OnboardingPhase.Ready, [
        OnboardingPhase.Welcome,
        OnboardingPhase.SessionDiscovery,
        OnboardingPhase.Account,
        OnboardingPhase.CreateOrganization,
        OnboardingPhase.SyncPolicy,
        OnboardingPhase.InviteTeam,
        OnboardingPhase.DashboardAvailable,
        OnboardingPhase.DashboardTour,
      ]),
    });

    expect(onAnalysisAgreed).not.toHaveBeenCalled();
  });

  it("routes Start to the run's poster and never to the server mutation", () => {
    const run = guestRun();
    renderHost({ run });

    fireEvent.click(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    );

    expect(run.postTransition).toHaveBeenCalledWith(run.snapshot, {
      type: OnboardingEvent.Start,
    });
    expect(mockHostDeps.mutate).not.toHaveBeenCalled();
  });

  it("disables the server snapshot query while a run owns the mount", () => {
    renderHost({ run: guestRun() });

    expect(mockHostDeps.useGuidedOnboardingSnapshot).toHaveBeenCalledWith(
      OnboardingHost.Desktop,
      { enabled: false }
    );
  });

  it("leaves the server read enabled when no run is supplied", () => {
    renderHost();

    expect(mockHostDeps.useGuidedOnboardingSnapshot).toHaveBeenCalledWith(
      OnboardingHost.Desktop,
      { enabled: true }
    );
  });

  it("advances Session Discovery through the machine instead of just navigating", () => {
    const run = guestRun(OnboardingPhase.SessionDiscovery);
    renderHost({ run });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(run.postTransition).toHaveBeenCalledWith(
      run.snapshot,
      { type: OnboardingEvent.ContinueFromDiscovery },
      { analytics: {} }
    );
  });

  it("routes the Account step's Sign in control to the host's sign-in", () => {
    const onSignIn = vi.fn();
    const run = guestRun(OnboardingPhase.Account);
    renderHost({ onSignIn, run });

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(run.postTransition).not.toHaveBeenCalled();
  });

  it("attaches the host's account_mode to the account-step completion", () => {
    const run = establishedAccountRun();
    renderHost({
      accountMode: [
        OnboardingAccountMode.Created,
        OnboardingAccountMode.SignedIn,
      ],
      run,
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(run.postTransition).toHaveBeenCalledWith(
      run.snapshot,
      {
        provider: AccountProvider.GitHub,
        type: OnboardingEvent.AccountEstablished,
      },
      {
        analytics: {
          accountMode: [
            OnboardingAccountMode.Created,
            OnboardingAccountMode.SignedIn,
          ],
        },
      }
    );
  });

  it("posts the account completion with the original arity when no host observed an auth return", () => {
    const run = establishedAccountRun();
    renderHost({ run });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(run.postTransition).toHaveBeenCalledWith(run.snapshot, {
      provider: AccountProvider.GitHub,
      type: OnboardingEvent.AccountEstablished,
    });
  });

  it("still posts through the server when a snapshot exists and no run is given", () => {
    const snapshot = guestSnapshot();
    mockHostDeps.useGuidedOnboardingSnapshot.mockReturnValue({
      data: snapshot,
      isLoading: false,
    });

    renderHost();
    fireEvent.click(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    );

    expect(mockHostDeps.mutate).toHaveBeenCalledWith(
      { event: { type: OnboardingEvent.Start }, snapshot },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
  });
});

function renderHost(
  props: Partial<ComponentProps<typeof GuidedOnboardingDialogHost>> = {}
) {
  return render(<GuidedOnboardingDialogHost {...hostProps(props)} />);
}

function hostProps(
  props: Partial<ComponentProps<typeof GuidedOnboardingDialogHost>>
): ComponentProps<typeof GuidedOnboardingDialogHost> {
  return {
    analysisStarted: true,
    brand: <span>Closedloop.ai</span>,
    dashboardActive: false,
    desktopMode: true,
    host: OnboardingHost.Desktop,
    onBackFallback: vi.fn(),
    onDashboardAvailable: vi.fn(),
    ...props,
  };
}

function runAt(phase: OnboardingPhase, history: OnboardingPhase[]) {
  const snapshot = guestSnapshot(phase);
  return {
    isLoading: false,
    postTransition: vi.fn(),
    snapshot: {
      ...snapshot,
      state: serializeOnboardingState({
        ...createInitialOnboardingState(),
        history,
        phase,
      }),
    },
  };
}

function guestSnapshot(
  phase: OnboardingPhase = OnboardingPhase.Welcome
): GuidedOnboardingSnapshot {
  return {
    attemptId: null,
    context: {
      accountProvider: null,
      accountStatus: AccountStatus.None,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Unknown,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Absent,
    revision: 0,
    state: serializeOnboardingState({
      ...createInitialOnboardingState(),
      history: historyFor(phase),
      phase,
    }),
  };
}

function historyFor(phase: OnboardingPhase): OnboardingPhase[] {
  if (phase === OnboardingPhase.Welcome) {
    return [];
  }
  if (phase === OnboardingPhase.SessionDiscovery) {
    return [OnboardingPhase.Welcome];
  }
  if (phase === OnboardingPhase.SyncPolicy) {
    return [
      OnboardingPhase.Welcome,
      OnboardingPhase.SessionDiscovery,
      OnboardingPhase.Account,
      OnboardingPhase.CreateOrganization,
    ];
  }
  return [OnboardingPhase.Welcome, OnboardingPhase.SessionDiscovery];
}

function establishedAccountRun() {
  const snapshot = guestSnapshot(OnboardingPhase.Account);
  return {
    isLoading: false,
    postTransition: vi.fn(),
    snapshot: {
      ...snapshot,
      context: {
        ...snapshot.context,
        accountProvider: AccountProvider.GitHub,
        accountStatus: AccountStatus.Established,
      },
    },
  };
}

function guestRun(phase?: OnboardingPhase) {
  return {
    isLoading: false,
    postTransition: vi.fn(),
    snapshot: guestSnapshot(phase),
  };
}
