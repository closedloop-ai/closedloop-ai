import {
  OnboardingEvent,
  OnboardingRejection,
} from "@repo/api/src/types/onboarding-events";
import {
  type OnboardingContext,
  type OnboardingMachineState,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import {
  type OnboardingTransitionResult,
  transitionOnboarding,
} from "@repo/app/onboarding/lib/onboarding-transitions";

export function settleGuestRunToReady(
  state: OnboardingMachineState,
  context: OnboardingContext
): OnboardingTransitionResult {
  switch (state.phase) {
    case OnboardingPhase.Ready:
      return { state, status: "moved" };
    case OnboardingPhase.DashboardAvailable: {
      const entered = transitionOnboarding(
        state,
        { type: OnboardingEvent.DashboardEntered },
        context
      );
      return entered.status === "moved"
        ? settleGuestRunToReady(entered.state, context)
        : entered;
    }
    case OnboardingPhase.DashboardTour:
      return transitionOnboarding(
        state,
        { type: OnboardingEvent.DeferTour },
        context
      );
    case OnboardingPhase.Welcome:
    case OnboardingPhase.SessionDiscovery:
    case OnboardingPhase.Account:
    case OnboardingPhase.CreateOrganization:
    case OnboardingPhase.ChooseOrganization:
    case OnboardingPhase.SyncPolicy:
    case OnboardingPhase.InviteTeam:
    case OnboardingPhase.DownloadDesktop:
    case OnboardingPhase.ConnectGitHub:
      return {
        reason: OnboardingRejection.NotAllowedFromPhase,
        status: "rejected",
      };
    default:
      return unmappedPhase(state.phase);
  }
}

function unmappedPhase(phase: never): never {
  throw new Error(`settleGuestRunToReady: unmapped onboarding phase ${phase}`);
}
