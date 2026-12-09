import { resolvePendingOnboardingStep } from "@repo/api/src/types/onboarding-completion";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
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
import { describe, expect, it } from "vitest";
import { context, move, stateAt } from "./onboarding-transitions-test-helpers";

type AuthMethodCase = {
  method: string;
  accountProvider: AccountProvider | null;
  githubConnected: boolean;
  owesGitHubStep: boolean;
};

const AUTH_METHODS: readonly AuthMethodCase[] = [
  {
    method: "GitHub",
    accountProvider: AccountProvider.GitHub,
    githubConnected: true,
    owesGitHubStep: false,
  },
  {
    method: "GitHub without a usable data grant",
    accountProvider: AccountProvider.GitHub,
    githubConnected: false,
    owesGitHubStep: true,
  },
  {
    method: "Google",
    accountProvider: AccountProvider.Google,
    githubConnected: false,
    owesGitHubStep: true,
  },
  {
    method: "email",
    accountProvider: AccountProvider.Email,
    githubConnected: false,
    owesGitHubStep: true,
  },
  {
    method: "a provider this build does not know",
    accountProvider: null,
    githubConnected: false,
    owesGitHubStep: true,
  },
  {
    method: "Google second-user",
    accountProvider: AccountProvider.Google,
    githubConnected: true,
    owesGitHubStep: false,
  },
];

function webContextAfterAccount(
  authCase: AuthMethodCase,
  overrides: Partial<OnboardingContext> = {}
): OnboardingContext {
  return context({
    host: OnboardingHost.Web,
    membership: OrganizationMembership.FirstUser,
    organizationActive: KnownFlag.Yes,
    accountStatus: AccountStatus.Established,
    accountProvider: authCase.accountProvider,
    githubConnected: authCase.githubConnected,
    githubDataConnectionStatusMeasured: true,
    // These cases assert where the download gate EXITS to, so the first user's
    // session-synced hold (ISS-14953) is already satisfied.
    organizationHasSyncedSessionData: KnownFlag.Yes,
    ...overrides,
  });
}

function requirePhase(
  state: OnboardingMachineState,
  phase: OnboardingPhase
): OnboardingMachineState {
  if (state.phase !== phase) {
    throw new Error(`expected the run at ${phase}, found ${state.phase}`);
  }
  return state;
}

function driveWebRunToDownloadGate(authCase: AuthMethodCase): {
  ctx: OnboardingContext;
  state: OnboardingMachineState;
} {
  const beforeAccount = webContextAfterAccount(authCase, {
    accountStatus: AccountStatus.None,
    accountProvider: null,
    githubConnected: false,
  });
  const ctx = webContextAfterAccount(authCase);

  const atAccount = requirePhase(
    move(
      stateAt(OnboardingPhase.Welcome),
      { type: OnboardingEvent.Start },
      beforeAccount
    ),
    OnboardingPhase.Account
  );
  const provider = authCase.accountProvider ?? AccountProvider.Email;
  const atInvite = requirePhase(
    move(
      atAccount,
      { type: OnboardingEvent.AccountEstablished, provider },
      ctx
    ),
    OnboardingPhase.InviteTeam
  );
  const atDownload = move(
    atInvite,
    { type: OnboardingEvent.SkipInvitations },
    ctx
  );

  return { ctx, state: atDownload };
}

describe("the initial Web run's GitHub step, per auth method", () => {
  for (const authCase of AUTH_METHODS) {
    const destination = authCase.owesGitHubStep
      ? OnboardingPhase.ConnectGitHub
      : OnboardingPhase.DashboardAvailable;

    it(`routes a ${authCase.method} signup from the download gate to ${destination}`, () => {
      const { ctx, state } = driveWebRunToDownloadGate(authCase);
      expect(state.phase).toBe(OnboardingPhase.DownloadDesktop);

      const downloaded = move(
        state,
        { type: OnboardingEvent.DownloadDesktopApp },
        ctx
      );
      expect(downloaded.phase).toBe(destination);
      if (visitedHistory(destination).rooted) {
        expect(downloaded.history).toEqual([]);
      } else {
        expect(downloaded.history).toContain(OnboardingPhase.DownloadDesktop);
      }
    });
  }
});

describe("a Web GitHub signup with a usable connection is not asked again", () => {
  const githubCase = AUTH_METHODS[0];

  it("reaches the Dashboard with the step absent from the whole run", () => {
    if (githubCase === undefined) {
      throw new Error("the GitHub auth-method row is missing");
    }
    const { ctx, state } = driveWebRunToDownloadGate(githubCase);
    expect(state.phase).toBe(OnboardingPhase.DownloadDesktop);

    const settled = move(
      state,
      { type: OnboardingEvent.DownloadDesktopApp },
      ctx
    );

    const chain = [...settled.history, settled.phase];
    expect(chain).not.toContain(OnboardingPhase.ConnectGitHub);
    expect(settled.history).toEqual([]);
    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });
});

describe("a Web client reading an older snapshot", () => {
  it("keeps the provider branch when the data-status measurement signal is absent", () => {
    const githubWithoutRegistry = AUTH_METHODS[1];
    if (githubWithoutRegistry === undefined) {
      throw new Error("the GitHub missing-grant row is missing");
    }
    const { ctx, state } = driveWebRunToDownloadGate(githubWithoutRegistry);

    const settled = move(
      state,
      { type: OnboardingEvent.DownloadDesktopApp },
      { ...ctx, githubDataConnectionStatusMeasured: undefined }
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });
});

describe("a resumed Web download step", () => {
  it("ends at the Dashboard rather than chaining the GitHub step", () => {
    const googleCase = AUTH_METHODS[2];
    if (googleCase === undefined) {
      throw new Error("the Google auth-method row is missing");
    }
    const resumed = stateAt(OnboardingPhase.DownloadDesktop, {
      history: [OnboardingPhase.DashboardAvailable],
      resuming: true,
      organizationEstablished: true,
    });

    const settled = move(
      resumed,
      { type: OnboardingEvent.DownloadDesktopApp },
      webContextAfterAccount(googleCase)
    );
    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
    expect(settled.resuming).toBe(false);
  });
});

describe("the deferred GitHub checklist item survives the new in-run step", () => {
  it("still offers the step to a Web reader who skipped it", () => {
    const googleCase = AUTH_METHODS[2];
    if (googleCase === undefined) {
      throw new Error("the Google auth-method row is missing");
    }
    const { ctx, state } = driveWebRunToDownloadGate(googleCase);
    expect(state.phase).toBe(OnboardingPhase.DownloadDesktop);
    const atGitHub = move(
      state,
      { type: OnboardingEvent.DownloadDesktopApp },
      ctx
    );
    expect(atGitHub.phase).toBe(OnboardingPhase.ConnectGitHub);

    const settled = move(atGitHub, { type: OnboardingEvent.SkipGitHub }, ctx);
    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);

    expect(
      resolvePendingOnboardingStep({ ...ctx, desktopAppDownloaded: true })
    ).toBe(PendingOnboardingStep.ConnectGitHub);
  });
});

describe("the Desktop arm is unchanged", () => {
  it("keeps the provider decision if Desktop ever reaches the download gate", () => {
    const settled = move(
      stateAt(OnboardingPhase.DownloadDesktop, {
        history: [OnboardingPhase.Welcome],
        organizationEstablished: true,
      }),
      { type: OnboardingEvent.DownloadDesktopApp },
      context({
        host: OnboardingHost.Desktop,
        accountStatus: AccountStatus.Established,
        accountProvider: AccountProvider.GitHub,
        githubConnected: false,
        githubDataConnectionStatusMeasured: true,
      })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });

  it("still resolves its own GitHub step straight out of invitations", () => {
    const googleCase = AUTH_METHODS[2];
    if (googleCase === undefined) {
      throw new Error("the Google auth-method row is missing");
    }
    const desktop = context({
      host: OnboardingHost.Desktop,
      accountStatus: AccountStatus.Established,
      accountProvider: googleCase.accountProvider,
      githubConnected: false,
    });

    const settled = move(
      stateAt(OnboardingPhase.InviteTeam, {
        history: [OnboardingPhase.Welcome],
        organizationEstablished: true,
      }),
      { type: OnboardingEvent.SkipInvitations },
      desktop
    );
    expect(settled.phase).toBe(OnboardingPhase.ConnectGitHub);
    expect(settled.history).not.toContain(OnboardingPhase.DownloadDesktop);
  });

  it("still treats GitHub account provenance as sufficient on its initial invitation exit", () => {
    const settled = move(
      stateAt(OnboardingPhase.InviteTeam, {
        history: [OnboardingPhase.Welcome],
        organizationEstablished: true,
      }),
      { type: OnboardingEvent.SkipInvitations },
      context({
        host: OnboardingHost.Desktop,
        accountStatus: AccountStatus.Established,
        accountProvider: AccountProvider.GitHub,
        githubConnected: false,
        githubDataConnectionStatusMeasured: true,
      })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });
});

function visitedHistory(destination: OnboardingPhase) {
  return destination === OnboardingPhase.DashboardAvailable
    ? { rooted: true }
    : { rooted: false };
}
