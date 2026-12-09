import {
  FirstOrgUserValue,
  type OnboardingAccountModes,
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
  OnboardingEntryPoint,
  type OnboardingSyncPolicyChoice,
  OrgMembershipOutcome,
} from "@repo/api/src/types/onboarding-analytics";
import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import {
  type OnboardingContext,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import type { SurfaceAnalyticsProperties } from "@repo/api/src/types/surface-analytics";
import type { OnboardingFlowSession } from "./onboarding-flow-session";

export type OnboardingFunnelEmission = {
  event: OnboardingAnalyticsEvent;
  properties: SurfaceAnalyticsProperties;
};

export type OnboardingTransitionAnalyticsOutcome = {
  invitesSentCount?: number;
  sessionsFoundCount?: number;
  harnessesDetectedCount?: number;
  harnessesDetected?: readonly string[];
  syncPolicyChoice?: OnboardingSyncPolicyChoice;
  accountMode?: OnboardingAccountModes;
};

export const ONBOARDING_STEP_INDEX: Record<
  OnboardingHost,
  Record<OnboardingPhase, number | null>
> = {
  [OnboardingHost.Web]: {
    [OnboardingPhase.Welcome]: 0,
    [OnboardingPhase.SessionDiscovery]: null,
    [OnboardingPhase.Account]: 1,
    [OnboardingPhase.CreateOrganization]: 2,
    [OnboardingPhase.ChooseOrganization]: 2,
    [OnboardingPhase.SyncPolicy]: null,
    [OnboardingPhase.InviteTeam]: 3,
    [OnboardingPhase.DownloadDesktop]: 4,
    [OnboardingPhase.ConnectGitHub]: 5,
    [OnboardingPhase.DashboardAvailable]: 6,
    [OnboardingPhase.DashboardTour]: 7,
    [OnboardingPhase.Ready]: 8,
  },
  [OnboardingHost.Desktop]: {
    [OnboardingPhase.Welcome]: 0,
    [OnboardingPhase.SessionDiscovery]: 1,
    [OnboardingPhase.Account]: 2,
    [OnboardingPhase.CreateOrganization]: 3,
    [OnboardingPhase.ChooseOrganization]: 3,
    [OnboardingPhase.SyncPolicy]: 4,
    [OnboardingPhase.InviteTeam]: 5,
    [OnboardingPhase.DownloadDesktop]: null,
    [OnboardingPhase.ConnectGitHub]: 6,
    [OnboardingPhase.DashboardAvailable]: 7,
    [OnboardingPhase.DashboardTour]: 8,
    [OnboardingPhase.Ready]: 9,
  },
};

const SKIP_EVENTS: ReadonlySet<OnboardingEventInput["type"]> = new Set([
  OnboardingEvent.SkipAccount,
  OnboardingEvent.SkipInvitations,
  OnboardingEvent.SkipDownload,
  OnboardingEvent.SkipGitHub,
]);

export function isOnboardingSkipEvent(event: OnboardingEventInput): boolean {
  return SKIP_EVENTS.has(event.type);
}

type StepOutcomeInput = {
  context: OnboardingContext;
  event: OnboardingEventInput;
  outcome?: OnboardingTransitionAnalyticsOutcome;
};

const STEP_COMPLETION_OUTCOME_PROPS: Record<
  OnboardingPhase,
  (input: StepOutcomeInput) => SurfaceAnalyticsProperties
> = {
  [OnboardingPhase.Welcome]: () => ({}),
  [OnboardingPhase.SessionDiscovery]: ({ outcome }) => ({
    ...(outcome?.sessionsFoundCount === undefined
      ? {}
      : {
          [OnboardingAnalyticsProperty.SessionsFoundCount]:
            outcome.sessionsFoundCount,
        }),
    ...(outcome?.harnessesDetectedCount === undefined
      ? {}
      : {
          [OnboardingAnalyticsProperty.HarnessesDetectedCount]:
            outcome.harnessesDetectedCount,
        }),
    ...(outcome?.harnessesDetected === undefined
      ? {}
      : {
          [OnboardingAnalyticsProperty.HarnessesDetected]:
            outcome.harnessesDetected,
        }),
  }),
  [OnboardingPhase.Account]: ({ event, outcome }) => ({
    ...(event.type === OnboardingEvent.AccountEstablished
      ? { [OnboardingAnalyticsProperty.AccountProvider]: event.provider }
      : {}),
    ...(outcome?.accountMode === undefined
      ? {}
      : { [OnboardingAnalyticsProperty.AccountMode]: outcome.accountMode }),
  }),
  [OnboardingPhase.CreateOrganization]: orgMembershipOutcomeProps,
  [OnboardingPhase.ChooseOrganization]: orgMembershipOutcomeProps,
  [OnboardingPhase.SyncPolicy]: ({ outcome }) =>
    outcome?.syncPolicyChoice === undefined
      ? {}
      : {
          [OnboardingAnalyticsProperty.SyncPolicyChoice]:
            outcome.syncPolicyChoice,
        },
  [OnboardingPhase.InviteTeam]: ({ outcome }) =>
    outcome?.invitesSentCount === undefined
      ? {}
      : {
          [OnboardingAnalyticsProperty.InvitesSentCount]:
            outcome.invitesSentCount,
        },
  [OnboardingPhase.DownloadDesktop]: ({ event }) => ({
    [OnboardingAnalyticsProperty.DownloadClicked]:
      event.type === OnboardingEvent.DownloadDesktopApp,
    [OnboardingAnalyticsProperty.SkipAvailable]: DOWNLOAD_SKIP_AVAILABLE,
  }),
  [OnboardingPhase.ConnectGitHub]: ({ event }) => ({
    [OnboardingAnalyticsProperty.GitHubConnected]:
      event.type === OnboardingEvent.ConnectGitHub,
  }),
  [OnboardingPhase.DashboardAvailable]: () => ({}),
  [OnboardingPhase.DashboardTour]: () => ({}),
  [OnboardingPhase.Ready]: () => ({}),
};

export function onboardingEntryPointForHost(
  host: OnboardingHost
): OnboardingEntryPoint {
  return host === OnboardingHost.Desktop
    ? OnboardingEntryPoint.FreshInstall
    : OnboardingEntryPoint.WebSignup;
}

export function firstOrgUserValue(
  session: Pick<OnboardingFlowSession, "firstOrgUser">
): FirstOrgUserValue {
  return session.firstOrgUser ?? FirstOrgUserValue.Unknown;
}

export function onboardingContextProperties(input: {
  host: OnboardingHost;
  phase: OnboardingPhase;
  session: Pick<OnboardingFlowSession, "flowId" | "firstOrgUser">;
}): SurfaceAnalyticsProperties {
  const stepIndex = ONBOARDING_STEP_INDEX[input.host][input.phase];
  return {
    [OnboardingAnalyticsProperty.FlowId]: input.session.flowId,
    [OnboardingAnalyticsProperty.FirstOrgUser]: firstOrgUserValue(
      input.session
    ),
    ...(stepIndex === null
      ? {}
      : { [OnboardingAnalyticsProperty.StepIndex]: stepIndex }),
  };
}

export function deriveOnboardingTransitionEmissions(input: {
  context: OnboardingContext;
  event: OnboardingEventInput;
  host: OnboardingHost;
  nextState: OnboardingMachineState;
  outcome?: OnboardingTransitionAnalyticsOutcome;
  priorState: OnboardingMachineState;
  session: OnboardingFlowSession;
}): OnboardingFunnelEmission[] {
  const { context, event, host, nextState, outcome, priorState, session } =
    input;
  const priorPhase = priorState.phase;
  const nextPhase = nextState.phase;
  if (nextPhase === priorPhase) {
    return [];
  }
  const emissions: OnboardingFunnelEmission[] = [];
  const priorContextProps = onboardingContextProperties({
    host,
    phase: priorPhase,
    session,
  });

  if (event.type === OnboardingEvent.Back) {
    emissions.push({
      event: OnboardingAnalyticsEvent.StepBack,
      properties: {
        ...priorContextProps,
        [OnboardingAnalyticsProperty.FromStep]: priorPhase,
      },
    });
  } else if (isOnboardingSkipEvent(event)) {
    emissions.push({
      event: OnboardingAnalyticsEvent.StepSkipped,
      properties: {
        ...priorContextProps,
        [OnboardingAnalyticsProperty.Step]: priorPhase,
      },
    });
  } else if (
    event.type !== OnboardingEvent.ResumePendingStep &&
    event.type !== OnboardingEvent.DeferTour
  ) {
    emissions.push({
      event: OnboardingAnalyticsEvent.StepCompleted,
      properties: {
        ...priorContextProps,
        [OnboardingAnalyticsProperty.Step]: priorPhase,
        ...STEP_COMPLETION_OUTCOME_PROPS[priorPhase]({
          context,
          event,
          outcome,
        }),
      },
    });
  }

  emissions.push({
    event: OnboardingAnalyticsEvent.StepViewed,
    properties: {
      ...onboardingContextProperties({ host, phase: nextPhase, session }),
      [OnboardingAnalyticsProperty.Step]: nextPhase,
      ...(nextPhase === OnboardingPhase.DownloadDesktop
        ? {
            [OnboardingAnalyticsProperty.SkipAvailable]:
              DOWNLOAD_SKIP_AVAILABLE,
          }
        : {}),
    },
  });

  if (nextPhase === OnboardingPhase.Ready && !priorState.resuming) {
    emissions.push({
      event: OnboardingAnalyticsEvent.FlowCompleted,
      properties: {
        ...onboardingContextProperties({ host, phase: nextPhase, session }),
        [OnboardingAnalyticsProperty.StepsSkipped]: session.skippedSteps,
        ...(session.startedAtMs === null
          ? {}
          : {
              [OnboardingAnalyticsProperty.DurationSeconds]: Math.round(
                (Date.now() - session.startedAtMs) / 1000
              ),
            }),
      },
    });
  }

  return emissions;
}

function orgMembershipOutcomeProps({
  context,
}: StepOutcomeInput): SurfaceAnalyticsProperties {
  return {
    [OnboardingAnalyticsProperty.OrgMembership]:
      context.membership === OrganizationMembership.FirstUser
        ? OrgMembershipOutcome.Created
        : OrgMembershipOutcome.Joined,
  };
}

const DOWNLOAD_SKIP_AVAILABLE = false;
