import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  restoreOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import { OnboardingHost } from "@repo/api/src/types/onboarding-phase";

export function isDesktopOwnedRun(
  snapshot: GuidedOnboardingSnapshot | undefined
): boolean {
  if (!snapshot) {
    return false;
  }
  const continuedOnDesktop =
    snapshot.restoreOutcome === OnboardingRestoreOutcome.UnreachableOnHost &&
    snapshot.context.desktopAppDownloaded;
  return (
    (snapshot.startedOnHost === OnboardingHost.Desktop || continuedOnDesktop) &&
    !restoreOnboardingState(snapshot.state, OnboardingHost.Web).state.resuming
  );
}
