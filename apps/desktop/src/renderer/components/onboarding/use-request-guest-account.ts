import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import { PendingOnboardingStep } from "@repo/api/src/types/onboarding-phase";
import { useCallback } from "react";
import {
  getGuidedOnboardingRunOverride,
  useGuidedOnboardingRunOverride,
} from "./guided-onboarding-run-override-store";
import { canOfferAccount, useGuestOnboarding } from "./use-guest-onboarding";

export function useRequestGuestAccount(): (() => void) | undefined {
  const guest = useGuestOnboarding();
  const run = useGuidedOnboardingRunOverride();
  const request = useCallback(() => {
    const current = getGuidedOnboardingRunOverride();
    if (!current?.snapshot) {
      return;
    }
    current.postTransition(current.snapshot, {
      step: PendingOnboardingStep.CreateAccount,
      type: OnboardingEvent.ResumePendingStep,
    });
  }, []);
  if (!(canOfferAccount(guest) && run?.snapshot)) {
    return;
  }
  return request;
}
