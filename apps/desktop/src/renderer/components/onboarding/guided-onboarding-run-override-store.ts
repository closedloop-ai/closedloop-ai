import type { GuidedOnboardingRun } from "@repo/app/onboarding/lib/guided-onboarding-run";
import { useSyncExternalStore } from "react";

let guidedOnboardingRunOverride: GuidedOnboardingRun | undefined;
const listeners = new Set<() => void>();

function isSameRun(
  left: GuidedOnboardingRun | undefined,
  right: GuidedOnboardingRun | undefined
): boolean {
  if (left === right) {
    return true;
  }
  if (!(left && right)) {
    return false;
  }
  return (
    left.snapshot === right.snapshot &&
    left.isLoading === right.isLoading &&
    left.postTransition === right.postTransition
  );
}

export function setGuidedOnboardingRunOverride(
  run: GuidedOnboardingRun | undefined
): void {
  if (isSameRun(guidedOnboardingRunOverride, run)) {
    return;
  }
  guidedOnboardingRunOverride = run;
  for (const listener of listeners) {
    listener();
  }
}

export function clearGuidedOnboardingRunOverride(
  run: GuidedOnboardingRun | undefined
): void {
  if (!isSameRun(guidedOnboardingRunOverride, run)) {
    return;
  }
  guidedOnboardingRunOverride = undefined;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getGuidedOnboardingRunOverride():
  | GuidedOnboardingRun
  | undefined {
  return guidedOnboardingRunOverride;
}

export function useGuidedOnboardingRunOverride():
  | GuidedOnboardingRun
  | undefined {
  return useSyncExternalStore(
    subscribe,
    getGuidedOnboardingRunOverride,
    () => undefined
  );
}
