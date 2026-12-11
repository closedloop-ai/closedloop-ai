import {
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import type { SyncConsentLevel } from "../components/sync-consent";

export const SETUP_GATE_STEPS = [
  PendingOnboardingStep.DownloadDesktop,
  PendingOnboardingStep.ChooseSessionSync,
] as const;

export type SetupGateStep = (typeof SETUP_GATE_STEPS)[number];

export type SetupGateStepState = {
  complete: boolean;
  step: SetupGateStep;
};

export type SetupGate = {
  blocking: boolean;
  nextStep: SetupGateStep | null;
  steps: readonly SetupGateStepState[];
};

export type SetupGateInput = {
  desktopAppDownloaded: boolean;
  membership: unknown;
  syncPolicy: SyncConsentLevel | null;
};

export function resolveSetupGate({
  desktopAppDownloaded,
  membership,
  syncPolicy,
}: SetupGateInput): SetupGate {
  const steps: readonly SetupGateStepState[] = [
    {
      complete: desktopAppDownloaded,
      step: PendingOnboardingStep.DownloadDesktop,
    },
    {
      complete: syncPolicy !== null,
      step: PendingOnboardingStep.ChooseSessionSync,
    },
  ];
  const nextStep = steps.find((state) => !state.complete)?.step ?? null;
  const exempt = membership === OrganizationMembership.ExistingMember;
  return {
    blocking: !exempt && nextStep !== null,
    nextStep,
    steps,
  };
}

export function isSetupGateStepOwed(
  gate: SetupGate,
  step: SetupGateStep
): boolean {
  return (
    gate.blocking &&
    gate.steps.some((state) => state.step === step && !state.complete)
  );
}
