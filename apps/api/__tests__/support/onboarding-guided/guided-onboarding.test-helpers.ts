import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import type {
  GuidedTransitionAcceptance,
  GuidedTransitionRejection,
  GuidedTransitionResult,
} from "@/app/onboarding/guided/transition-service";

export function expectAccepted(
  result: GuidedTransitionResult
): GuidedTransitionAcceptance {
  if (!result.ok) {
    throw new Error(
      `expected an accepted transition, got status ${result.error.status}`
    );
  }
  return result.value;
}

export function expectRejected(
  result: GuidedTransitionResult
): GuidedTransitionRejection {
  if (result.ok) {
    throw new Error(
      `expected a rejected transition, got outcome ${result.value.outcome}`
    );
  }
  return result.error;
}

export function expectSnapshot(
  settled: GuidedTransitionAcceptance | GuidedTransitionRejection
): GuidedOnboardingSnapshot {
  if (settled.snapshot === null) {
    throw new Error("expected a composed snapshot, got null");
  }
  return settled.snapshot;
}

export function settledAs(result: GuidedTransitionResult): string {
  return result.ok ? result.value.outcome : String(result.error.status);
}
