import {
  PENDING_STEP_PRIORITY,
  phaseForPendingStep,
} from "./onboarding-completion.ts";
import {
  type OnboardingMachineState,
  OnboardingPhase,
} from "./onboarding-phase.ts";

export const ONBOARDING_HISTORY_ROOTS: readonly OnboardingPhase[] = [
  OnboardingPhase.Welcome,
  OnboardingPhase.DashboardAvailable,
];

export const PHASE_EDGES: Record<OnboardingPhase, readonly OnboardingPhase[]> =
  {
    [OnboardingPhase.Welcome]: [
      OnboardingPhase.Account,
      OnboardingPhase.ChooseOrganization,
      OnboardingPhase.CreateOrganization,
      OnboardingPhase.InviteTeam,
      OnboardingPhase.SessionDiscovery,
    ],
    [OnboardingPhase.SessionDiscovery]: [OnboardingPhase.Account],
    [OnboardingPhase.Account]: [
      OnboardingPhase.ChooseOrganization,
      OnboardingPhase.CreateOrganization,
      OnboardingPhase.DashboardAvailable,
      OnboardingPhase.InviteTeam,
      OnboardingPhase.SyncPolicy,
    ],
    [OnboardingPhase.CreateOrganization]: [
      OnboardingPhase.InviteTeam,
      OnboardingPhase.SyncPolicy,
    ],
    [OnboardingPhase.ChooseOrganization]: [
      OnboardingPhase.InviteTeam,
      OnboardingPhase.SyncPolicy,
    ],
    [OnboardingPhase.SyncPolicy]: [
      OnboardingPhase.InviteTeam,
      OnboardingPhase.SessionDiscovery,
    ],
    [OnboardingPhase.InviteTeam]: [
      OnboardingPhase.ConnectGitHub,
      OnboardingPhase.DashboardAvailable,
      OnboardingPhase.DownloadDesktop,
    ],
    [OnboardingPhase.DownloadDesktop]: [
      OnboardingPhase.ConnectGitHub,
      OnboardingPhase.DashboardAvailable,
    ],
    [OnboardingPhase.ConnectGitHub]: [OnboardingPhase.DashboardAvailable],
    [OnboardingPhase.DashboardAvailable]: [
      OnboardingPhase.Account,
      OnboardingPhase.ConnectGitHub,
      OnboardingPhase.DashboardTour,
      OnboardingPhase.DownloadDesktop,
      OnboardingPhase.InviteTeam,
      OnboardingPhase.Ready,
      OnboardingPhase.SyncPolicy,
    ],
    [OnboardingPhase.DashboardTour]: [OnboardingPhase.Ready],
    [OnboardingPhase.Ready]: [],
  };

const LEGACY_RESTORE_EDGES: Partial<
  Record<OnboardingPhase, readonly OnboardingPhase[]>
> = {
  [OnboardingPhase.Welcome]: [OnboardingPhase.SyncPolicy],
};

const RESUMABLE_PHASES: readonly OnboardingPhase[] =
  PENDING_STEP_PRIORITY.map(phaseForPendingStep);

function isWalkableChain(chain: readonly OnboardingPhase[]): boolean {
  const root = chain[0];
  if (root === undefined || !ONBOARDING_HISTORY_ROOTS.includes(root)) {
    return false;
  }
  for (let index = 1; index < chain.length; index += 1) {
    const from = chain[index - 1];
    const to = chain[index];
    if (from === undefined || to === undefined) {
      return false;
    }
    if (
      !(
        PHASE_EDGES[from].includes(to) ||
        LEGACY_RESTORE_EDGES[from]?.includes(to)
      )
    ) {
      return false;
    }
  }
  return true;
}

export function isReachableOnboardingState(
  state: OnboardingMachineState
): boolean {
  if (!isWalkableChain([...state.history, state.phase])) {
    return false;
  }
  if (!state.resuming) {
    return true;
  }
  return (
    state.history.length === 1 &&
    state.history[0] === OnboardingPhase.DashboardAvailable &&
    RESUMABLE_PHASES.includes(state.phase)
  );
}
