import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  createInitialOnboardingState,
  OnboardingPhase,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import type { GuidedOnboardingRun } from "@repo/app/onboarding/lib/guided-onboarding-run";
import { act } from "@testing-library/react";
import { guestServerOnboardingContext } from "../guest-onboarding-context";
import {
  clearGuidedOnboardingRunOverride,
  setGuidedOnboardingRunOverride,
} from "../guided-onboarding-run-override-store";

type PostedTransition = Parameters<GuidedOnboardingRun["postTransition"]>;

export type RecordingGuestRun = {
  posted: PostedTransition[];
  snapshot: GuidedOnboardingSnapshot;
  withdraw: () => void;
};

export const RESUME_CREATE_ACCOUNT = {
  step: PendingOnboardingStep.CreateAccount,
  type: OnboardingEvent.ResumePendingStep,
} as const;

export function publishRecordingGuestRun(): RecordingGuestRun {
  const posted: PostedTransition[] = [];
  const snapshot: GuidedOnboardingSnapshot = {
    attemptId: null,
    context: guestServerOnboardingContext(true),
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Restored,
    revision: 4,
    state: serializeOnboardingState({
      ...createInitialOnboardingState(),
      phase: OnboardingPhase.DashboardAvailable,
    }),
  };
  const run: GuidedOnboardingRun = {
    isLoading: false,
    postTransition: (...call) => {
      posted.push(call);
    },
    snapshot,
  };
  act(() => setGuidedOnboardingRunOverride(run));
  return {
    posted,
    snapshot,
    withdraw: () => act(() => clearGuidedOnboardingRunOverride(run)),
  };
}
