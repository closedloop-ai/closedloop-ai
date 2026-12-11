import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import { buildOnboardingContext } from "../guided-onboarding-fixtures";
import {
  chooseActiveOrganization,
  transitionOnboarding,
} from "../onboarding-transitions";

describe("the organization branch for a first user", () => {
  const entries = [
    {
      entry: "Web Welcome",
      from: OnboardingPhase.Welcome,
      event: { type: OnboardingEvent.Start },
      host: OnboardingHost.Web,
    },
    ...Object.values(OnboardingHost).map((host) => ({
      entry: `${host} Account`,
      from: OnboardingPhase.Account,
      event: {
        type: OnboardingEvent.AccountEstablished,
        provider: AccountProvider.Google,
      },
      host,
    })),
  ] satisfies readonly {
    entry: string;
    from: OnboardingPhase;
    event: OnboardingEventInput;
    host: OnboardingHost;
  }[];

  it.each(
    entries.map((entry) => ({
      ...entry,
      organizationActive: KnownFlag.Unknown,
    }))
  )(
    "chooses from $entry when organizationActive is $organizationActive",
    ({ event, from, host, organizationActive }) => {
      const ctx = buildOnboardingContext({
        accountStatus: AccountStatus.Established,
        host,
        membership: OrganizationMembership.FirstUser,
        organizationActive,
      });
      expect(
        transitionOnboarding(
          { ...createInitialOnboardingState(), phase: from },
          event,
          ctx
        )
      ).toMatchObject({
        state: { phase: OnboardingPhase.ChooseOrganization },
        status: "moved",
      });
    }
  );

  it.each(entries)(
    "skips Choose and goes on to the next step from $entry when an organization is active",
    ({ event, from, host }) => {
      const ctx = buildOnboardingContext({
        accountStatus: AccountStatus.Established,
        host,
        membership: OrganizationMembership.FirstUser,
        organizationActive: KnownFlag.Yes,
      });
      const result = transitionOnboarding(
        { ...createInitialOnboardingState(), phase: from },
        event,
        ctx
      );
      expect(result).toMatchObject({
        state: {
          organizationEstablished: true,
          phase:
            host === OnboardingHost.Desktop
              ? OnboardingPhase.SyncPolicy
              : OnboardingPhase.InviteTeam,
        },
        status: "moved",
      });
    }
  );

  it.each(entries)(
    "creates one only with no active organization from $entry",
    ({ event, from, host }) => {
      const ctx = buildOnboardingContext({
        accountStatus: AccountStatus.Established,
        host,
        membership: OrganizationMembership.FirstUser,
        organizationActive: KnownFlag.No,
      });
      expect(
        transitionOnboarding(
          { ...createInitialOnboardingState(), phase: from },
          event,
          ctx
        )
      ).toMatchObject({
        state: { phase: OnboardingPhase.CreateOrganization },
        status: "moved",
      });
    }
  );
});

describe("chooseActiveOrganization", () => {
  const passedCreate = {
    ...createInitialOnboardingState(),
    history: [
      OnboardingPhase.Welcome,
      OnboardingPhase.Account,
      OnboardingPhase.CreateOrganization,
    ],
    phase: OnboardingPhase.InviteTeam,
  };

  it.each([KnownFlag.Yes, KnownFlag.Unknown])(
    "reads create as choose when organizationActive is %s",
    (organizationActive) => {
      expect(
        chooseActiveOrganization(
          { ...passedCreate, phase: OnboardingPhase.CreateOrganization },
          organizationActive
        ).phase
      ).toBe(OnboardingPhase.ChooseOrganization);
      expect(
        chooseActiveOrganization(passedCreate, organizationActive).history
      ).toEqual([
        OnboardingPhase.Welcome,
        OnboardingPhase.Account,
        OnboardingPhase.ChooseOrganization,
      ]);
    }
  );

  it("leaves create alone for a session with no organization", () => {
    expect(chooseActiveOrganization(passedCreate, KnownFlag.No)).toEqual(
      passedCreate
    );
  });
});

describe("a finished run that skipped Choose", () => {
  const FINISH_EVENTS: readonly OnboardingEventInput[] = [
    { type: OnboardingEvent.SkipInvitations },
    { type: OnboardingEvent.DownloadDesktopApp },
    { type: OnboardingEvent.SkipGitHub },
    { type: OnboardingEvent.DashboardEntered },
    { type: OnboardingEvent.DeferTour },
  ];

  it.each([
    { host: OnboardingHost.Web, start: OnboardingPhase.Welcome },
    { host: OnboardingHost.Web, start: OnboardingPhase.Account },
    { host: OnboardingHost.Desktop, start: OnboardingPhase.Account },
  ])(
    "is persisted without the skip hop on $host from $start",
    ({ host, start }) => {
      const ctx = buildOnboardingContext({
        accountStatus: AccountStatus.Established,
        githubConnected: true,
        host,
        membership: OrganizationMembership.ExistingMember,
        organizationActive: KnownFlag.Yes,
        organizationHasSyncedSessionData: KnownFlag.Yes,
        desktopAppDownloaded: true,
      });
      let state: OnboardingMachineState = {
        ...createInitialOnboardingState(),
        phase: start,
      };
      const entry: OnboardingEventInput =
        start === OnboardingPhase.Welcome
          ? { type: OnboardingEvent.Start }
          : {
              type: OnboardingEvent.AccountEstablished,
              provider: AccountProvider.Google,
            };
      const first = transitionOnboarding(state, entry, ctx);
      expect(first.status).toBe("moved");
      if (first.status !== "moved") {
        return;
      }
      state = first.state;
      if (state.phase === OnboardingPhase.SyncPolicy) {
        const synced = transitionOnboarding(
          state,
          { type: OnboardingEvent.ContinueFromSyncPolicy },
          ctx
        );
        expect(synced.status).toBe("moved");
        if (synced.status === "moved") {
          state = synced.state;
        }
      }
      for (const event of FINISH_EVENTS) {
        if (state.phase === OnboardingPhase.DashboardAvailable) {
          break;
        }
        const result = transitionOnboarding(state, event, ctx);
        if (result.status === "moved") {
          state = result.state;
        }
      }
      expect(state.phase).toBe(OnboardingPhase.DashboardAvailable);
      expect(state.history).toEqual([]);
    }
  );
});
