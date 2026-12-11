import { OnboardingHost } from "@repo/api/src/types/onboarding-phase";
import type { GuidedGettingStartedViewInput } from "@repo/app/onboarding/hooks/use-guided-getting-started-view";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { useGuidedOnboardingRunOverride } from "./guided-onboarding-run-override-store";
import { syncConsentRecordedFlag } from "./sync-consent-recorded-flag";
import { useSyncConsentRecord } from "./use-sync-consent-record";

/**
 * What the signed-in sidebar Getting started card is drawn from. Read by the
 * card itself and by the inline invite card (ISS-14699), which withholds while
 * the Getting started card is on its invite step — one derivation, so the two
 * cannot disagree about which run and which consent read they are looking at.
 */
export function useDesktopGuidedGettingStartedInput(): GuidedGettingStartedViewInput & {
  analysisStarted: true;
  host: typeof OnboardingHost.Desktop;
} {
  const { state: authState } = useDesktopAuth();
  const syncConsent = useSyncConsentRecord(authState.userId);
  // ISS-11251: the same run the modal in the sibling tree is rendering. Without
  // it the card counted the SERVER run and posted a server transition the modal
  // was not watching, so its press did nothing at all.
  const run = useGuidedOnboardingRunOverride();

  return {
    analysisStarted: true,
    host: OnboardingHost.Desktop,
    run,
    syncConsentReadSettled: syncConsent.isResolved,
    syncConsentRecorded: syncConsentRecordedFlag(
      syncConsent.record,
      authState.organizationId
    ),
  };
}
