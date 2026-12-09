"use client";

import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  isBlockingPhase,
  type OnboardingMachineState,
} from "@repo/api/src/types/onboarding-phase";
import { useLayoutEffect } from "react";

export function useOnboardingModalOpen(
  snapshot: GuidedOnboardingSnapshot | null,
  currentState: OnboardingMachineState | null,
  recoveredRevision: number | null,
  onOpenChange?: (open: boolean) => void,
  snapshotReadFailed = false
): boolean {
  const open =
    snapshotReadFailed ||
    (snapshot !== null &&
      currentState !== null &&
      recoveredRevision !== snapshot.revision &&
      isBlockingPhase(currentState.phase));

  useLayoutEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [onOpenChange, open]);
  return open;
}
