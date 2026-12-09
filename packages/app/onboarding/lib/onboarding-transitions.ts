import {
  phaseForPendingStep,
  resolvePendingOnboardingStep,
} from "@repo/api/src/types/onboarding-completion";
import {
  OnboardingEvent,
  type OnboardingEventInput,
  OnboardingRejection,
} from "@repo/api/src/types/onboarding-events";
import {
  AccountProvider,
  AccountStatus,
  isBackAllowedFrom,
  isBlockingPhase,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import type { AuthSnapshot } from "../../shared/auth/auth-adapter";
import { canRecordDashboardTourCompletion } from "./dashboard-tour-completion";

export type OnboardingTransitionResult =
  | { status: "moved"; state: OnboardingMachineState }
  | { status: "rejected"; reason: OnboardingRejection };

function moved(state: OnboardingMachineState): OnboardingTransitionResult {
  return { status: "moved", state };
}

function rejected(reason: OnboardingRejection): OnboardingTransitionResult {
  return { status: "rejected", reason };
}

function advance(
  state: OnboardingMachineState,
  phase: OnboardingPhase,
  resuming = state.resuming,
  organizationEstablished = state.organizationEstablished,
  accountProvider = state.accountProvider
): OnboardingTransitionResult {
  const history = [...state.history, state.phase];
  return moved({
    phase,

    history:
      phase === OnboardingPhase.DashboardAvailable &&
      hasOrganizationSkipHop([...history, phase])
        ? []
        : history,
    accountProvider,
    resuming,
    organizationEstablished,
  });
}

export function resolvePostWelcomePhase(
  context: OnboardingContext
): OnboardingPhase {
  if (context.host === OnboardingHost.Desktop) {
    return OnboardingPhase.SessionDiscovery;
  }
  if (context.accountStatus === AccountStatus.Established) {
    return resolveOrganizationPhase(context);
  }
  return OnboardingPhase.Account;
}

export function resolveOrganizationPhase(
  context: OnboardingContext
): OnboardingPhase {
  return context.membership === OrganizationMembership.FirstUser &&
    context.organizationActive === KnownFlag.No
    ? OnboardingPhase.CreateOrganization
    : OnboardingPhase.ChooseOrganization;
}

export function resolvePostOrganizationPhase(
  context: OnboardingContext
): OnboardingPhase {
  return context.host === OnboardingHost.Desktop
    ? OnboardingPhase.SyncPolicy
    : OnboardingPhase.InviteTeam;
}

export function resolvePostInvitePhase(
  state: OnboardingMachineState,
  context: OnboardingContext
): OnboardingPhase {
  if (state.resuming) {
    return OnboardingPhase.DashboardAvailable;
  }
  if (context.host === OnboardingHost.Web) {
    return OnboardingPhase.DownloadDesktop;
  }
  if (requiresGitHubStep(context)) {
    return OnboardingPhase.ConnectGitHub;
  }
  return OnboardingPhase.DashboardAvailable;
}

function resolvePostDownloadPhase(
  state: OnboardingMachineState,
  context: OnboardingContext
): OnboardingPhase {
  if (state.resuming) {
    return OnboardingPhase.DashboardAvailable;
  }
  if (
    context.host === OnboardingHost.Web &&
    context.githubDataConnectionStatusMeasured === true
  ) {
    return context.githubConnected
      ? OnboardingPhase.DashboardAvailable
      : OnboardingPhase.ConnectGitHub;
  }
  return requiresGitHubStep(context)
    ? OnboardingPhase.ConnectGitHub
    : OnboardingPhase.DashboardAvailable;
}

export function requiresGitHubStep(context: OnboardingContext): boolean {
  return (
    context.accountProvider !== AccountProvider.GitHub &&
    !context.githubConnected
  );
}

export function canSkipAccount(context: OnboardingContext): boolean {
  return context.host === OnboardingHost.Desktop;
}

export function canContinueFromDiscovery(context: OnboardingContext): boolean {
  return context.analysisStarted;
}

function transitionFromWelcome(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.Start) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }
  const phase = resolvePostWelcomePhase(context);
  if (phase === OnboardingPhase.ChooseOrganization) {
    return advanceIntoOrganization(state, context);
  }
  return advance(state, phase);
}

function transitionFromSessionDiscovery(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.ContinueFromDiscovery) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }
  if (!canContinueFromDiscovery(context)) {
    return rejected(OnboardingRejection.GuardBlocked);
  }
  return advance(state, OnboardingPhase.Account);
}

function transitionFromAccount(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type === OnboardingEvent.SkipAccount) {
    if (!canSkipAccount(context)) {
      return rejected(OnboardingRejection.GuardBlocked);
    }

    return advance(state, OnboardingPhase.DashboardAvailable, false);
  }
  if (event.type !== OnboardingEvent.AccountEstablished) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }

  if (state.resuming && state.organizationEstablished) {
    return advance(
      state,
      OnboardingPhase.DashboardAvailable,
      false,
      state.organizationEstablished,
      event.provider
    );
  }

  return advanceIntoOrganization(state, context, false, event.provider);
}

const ORGANIZATION_SKIP_HOPS: readonly (readonly [
  OnboardingPhase,
  OnboardingPhase,
])[] = [
  [OnboardingPhase.Account, OnboardingPhase.SyncPolicy],
  [OnboardingPhase.Account, OnboardingPhase.InviteTeam],
  [OnboardingPhase.Welcome, OnboardingPhase.InviteTeam],
];

function hasOrganizationSkipHop(chain: readonly OnboardingPhase[]): boolean {
  return chain.some((phase, index) =>
    ORGANIZATION_SKIP_HOPS.some(
      ([from, to]) => phase === from && chain[index + 1] === to
    )
  );
}

/**
 * Leaves a phase for the organization branch. A session already acting in an
 * organization has nothing to choose: Choose would only ask it to confirm the
 * organization it just created or switched into (ISS-12476), so the run goes on
 * to the step after the organization, with the organization recorded as
 * established, exactly as the Choose step's `OrganizationReady` would have. The
 * Choose phase remains for runs persisted on it, for a session whose activity is
 * not known, and for an account holding a pending invitation to another
 * organization, which the step is where a reader accepts (ISS-15004).
 */
function advanceIntoOrganization(
  state: OnboardingMachineState,
  context: OnboardingContext,
  resuming = state.resuming,
  accountProvider = state.accountProvider
): OnboardingTransitionResult {
  if (
    resolveOrganizationPhase(context) === OnboardingPhase.ChooseOrganization &&
    context.organizationActive === KnownFlag.Yes &&
    context.pendingOrganizationInvitation !== true
  ) {
    return advance(
      state,
      resolvePostOrganizationPhase(context),
      resuming,
      true,
      accountProvider
    );
  }
  return advance(
    state,
    resolveOrganizationPhase(context),
    resuming,
    state.organizationEstablished,
    accountProvider
  );
}

function transitionFromOrganization(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.OrganizationReady) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }
  return advance(
    state,
    resolvePostOrganizationPhase(context),
    state.resuming,
    true
  );
}

function transitionFromSyncPolicy(
  state: OnboardingMachineState,
  event: OnboardingEventInput
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.ContinueFromSyncPolicy) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }

  if (state.resuming) {
    return moved({
      phase: OnboardingPhase.DashboardAvailable,
      history: [],
      accountProvider: state.accountProvider,
      resuming: false,
      organizationEstablished: state.organizationEstablished,
    });
  }
  return advance(
    state,
    state.organizationEstablished &&
      state.history.at(-1) !== OnboardingPhase.Welcome
      ? OnboardingPhase.InviteTeam
      : OnboardingPhase.SessionDiscovery
  );
}

function transitionFromInviteTeam(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  const sentOrSkipped =
    event.type === OnboardingEvent.SendInvitations ||
    event.type === OnboardingEvent.SkipInvitations;
  if (!sentOrSkipped) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }

  return advance(state, resolvePostInvitePhase(state, context), false);
}

function transitionFromDownloadDesktop(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.DownloadDesktopApp) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }
  // The event is accepted so the installer click is still recorded, but the run
  // stays on the step until a session has synced (ISS-14953).
  if (
    context.host === OnboardingHost.Web &&
    awaitsSyncedSession(state, context)
  ) {
    return moved(state);
  }
  return advance(state, resolvePostDownloadPhase(state, context), false);
}

/**
 * Whether the Web download step holds its forward move until the organization
 * has a synced SESSION or this reader's own Desktop has completed a sync
 * (ISS-14953, PRD-856 A1.1, operator ruling Saffi Hingorani 2026-12-01). Only
 * where the server reports `downloadSyncHold`. Every
 * reader of an initial run is held, an invitee into an empty organization
 * included; a resumed step is the reader asking for the installer. `Unknown`
 * is never `Yes`, and branch data never counts (ISS-14954).
 */
export function awaitsSyncedSession(
  state: Pick<OnboardingMachineState, "resuming">,
  context: Pick<
    OnboardingContext,
    | "desktopSyncSucceeded"
    | "downloadSyncHold"
    | "organizationHasSyncedSessionData"
  >
): boolean {
  return (
    context.downloadSyncHold === true &&
    !state.resuming &&
    context.organizationHasSyncedSessionData !== KnownFlag.Yes &&
    context.desktopSyncSucceeded !== true
  );
}

function transitionFromConnectGitHub(
  state: OnboardingMachineState,
  event: OnboardingEventInput
): OnboardingTransitionResult {
  const connectedOrSkipped =
    event.type === OnboardingEvent.ConnectGitHub ||
    event.type === OnboardingEvent.SkipGitHub;
  if (!connectedOrSkipped) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }
  return advance(state, OnboardingPhase.DashboardAvailable, false);
}

function transitionFromDashboardAvailable(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.DashboardEntered) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }

  const phase = context.tourCompleted
    ? OnboardingPhase.Ready
    : OnboardingPhase.DashboardTour;
  return advance(state, phase, false);
}

function transitionFromDashboardTour(
  state: OnboardingMachineState,
  event: OnboardingEventInput
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.DeferTour) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }
  return advance(state, OnboardingPhase.Ready, false);
}

function transitionOnFinishTour(
  state: OnboardingMachineState,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (state.phase === OnboardingPhase.DashboardTour) {
    return advance(state, OnboardingPhase.Ready, false);
  }
  if (
    !canRecordDashboardTourCompletion({
      phase: state.phase,
      tourCompleted: context.tourCompleted,
    })
  ) {
    return rejected(OnboardingRejection.GuardBlocked);
  }
  return moved(state);
}

function transitionFromReady(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type !== OnboardingEvent.ResumePendingStep) {
    return rejected(OnboardingRejection.NotAllowedFromPhase);
  }

  if (resolvePendingOnboardingStep(context) !== event.step) {
    return rejected(OnboardingRejection.StepNotPending);
  }

  return moved({
    phase: phaseForPendingStep(event.step),
    history: [OnboardingPhase.DashboardAvailable],
    accountProvider: state.accountProvider,
    resuming: true,
    organizationEstablished: state.organizationEstablished,
  });
}

function transitionBack(
  state: OnboardingMachineState
): OnboardingTransitionResult {
  const previous = state.history.at(-1);
  if (!previous) {
    return rejected(OnboardingRejection.NoHistory);
  }
  return moved({
    phase: previous,
    history: state.history.slice(0, -1),
    accountProvider: state.accountProvider,

    resuming:
      previous === OnboardingPhase.DashboardAvailable ? false : state.resuming,
    organizationEstablished: state.organizationEstablished,
  });
}

type PhaseTransition = (
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
) => OnboardingTransitionResult;

const PHASE_TRANSITIONS: Record<OnboardingPhase, PhaseTransition> = {
  [OnboardingPhase.Welcome]: transitionFromWelcome,
  [OnboardingPhase.SessionDiscovery]: transitionFromSessionDiscovery,
  [OnboardingPhase.Account]: transitionFromAccount,
  [OnboardingPhase.CreateOrganization]: transitionFromOrganization,
  [OnboardingPhase.ChooseOrganization]: transitionFromOrganization,
  [OnboardingPhase.SyncPolicy]: transitionFromSyncPolicy,
  [OnboardingPhase.InviteTeam]: transitionFromInviteTeam,
  [OnboardingPhase.DownloadDesktop]: transitionFromDownloadDesktop,
  [OnboardingPhase.ConnectGitHub]: transitionFromConnectGitHub,
  [OnboardingPhase.DashboardAvailable]: transitionFromDashboardAvailable,
  [OnboardingPhase.DashboardTour]: transitionFromDashboardTour,
  [OnboardingPhase.Ready]: transitionFromReady,
};

export function transitionOnboarding(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): OnboardingTransitionResult {
  if (event.type === OnboardingEvent.Back) {
    if (!(isBlockingPhase(state.phase) && isBackAllowedFrom(state))) {
      return rejected(OnboardingRejection.NotAllowedFromPhase);
    }
    return transitionBack(state);
  }

  if (event.type === OnboardingEvent.FinishTour) {
    return transitionOnFinishTour(state, context);
  }
  return PHASE_TRANSITIONS[state.phase](state, event, context);
}

export function chooseActiveOrganization(
  state: OnboardingMachineState,
  organizationActive: KnownFlag
): OnboardingMachineState {
  if (organizationActive === KnownFlag.No) {
    return state;
  }
  const choose = (phase: OnboardingPhase) =>
    phase === OnboardingPhase.CreateOrganization
      ? OnboardingPhase.ChooseOrganization
      : phase;
  return {
    ...state,
    history: state.history.map(choose),
    phase: choose(state.phase),
  };
}

export function organizationActiveFlag({
  isLoaded,
  orgId,
  userId,
}: Pick<AuthSnapshot, "isLoaded" | "orgId" | "userId">): KnownFlag {
  if (!isLoaded || userId === null) {
    return KnownFlag.Unknown;
  }
  return orgId === null ? KnownFlag.No : KnownFlag.Yes;
}

export function hasLeftWelcomeThroughStart(
  state: OnboardingMachineState
): boolean {
  return (
    isBlockingPhase(state.phase) &&
    state.history.includes(OnboardingPhase.Welcome)
  );
}
