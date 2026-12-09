import {
  AccountStatus,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  OnboardingPhase,
  PendingOnboardingStep,
} from "./onboarding-phase.ts";

const PENDING_STEP_RANK: Record<PendingOnboardingStep, number> = {
  [PendingOnboardingStep.CreateAccount]: 1,
  [PendingOnboardingStep.DownloadDesktop]: 2,
  [PendingOnboardingStep.ConnectGitHub]: 3,
  [PendingOnboardingStep.InviteTeam]: 4,
  [PendingOnboardingStep.ChooseSessionSync]: 5,
};

export const PENDING_STEP_PRIORITY: readonly PendingOnboardingStep[] =
  Object.keys(PENDING_STEP_RANK)
    .sort(
      (left, right) =>
        PENDING_STEP_RANK[left as PendingOnboardingStep] -
        PENDING_STEP_RANK[right as PendingOnboardingStep]
    )
    .map((step) => step as PendingOnboardingStep);

const PENDING_STEP_PHASE: Record<PendingOnboardingStep, OnboardingPhase> = {
  [PendingOnboardingStep.CreateAccount]: OnboardingPhase.Account,
  [PendingOnboardingStep.DownloadDesktop]: OnboardingPhase.DownloadDesktop,
  [PendingOnboardingStep.ConnectGitHub]: OnboardingPhase.ConnectGitHub,
  [PendingOnboardingStep.InviteTeam]: OnboardingPhase.InviteTeam,
  [PendingOnboardingStep.ChooseSessionSync]: OnboardingPhase.SyncPolicy,
};

const STEP_HOSTS: Record<PendingOnboardingStep, readonly OnboardingHost[]> = {
  [PendingOnboardingStep.CreateAccount]: [OnboardingHost.Desktop],
  [PendingOnboardingStep.DownloadDesktop]: [OnboardingHost.Web],
  [PendingOnboardingStep.ConnectGitHub]: [
    OnboardingHost.Desktop,
    OnboardingHost.Web,
  ],
  [PendingOnboardingStep.InviteTeam]: [
    OnboardingHost.Desktop,
    OnboardingHost.Web,
  ],
  [PendingOnboardingStep.ChooseSessionSync]: [OnboardingHost.Desktop],
};

function isStepApplicable(
  step: PendingOnboardingStep,
  context: OnboardingContext
): boolean {
  return STEP_HOSTS[step].includes(context.host);
}

function isStepOutstanding(
  step: PendingOnboardingStep,
  context: OnboardingContext
): boolean {
  switch (step) {
    case PendingOnboardingStep.CreateAccount:
      return context.accountStatus === AccountStatus.Skipped;
    case PendingOnboardingStep.DownloadDesktop:
      return !context.desktopAppDownloaded;
    case PendingOnboardingStep.ConnectGitHub:
      return !context.githubConnected;
    case PendingOnboardingStep.InviteTeam:
      return !context.teamInvited;
    case PendingOnboardingStep.ChooseSessionSync:
      return context.syncConsentRecorded !== KnownFlag.Yes;
    default: {
      const exhaustiveStep: never = step;
      return exhaustiveStep;
    }
  }
}

function isStepPending(
  step: PendingOnboardingStep,
  context: OnboardingContext
): boolean {
  return isStepApplicable(step, context) && isStepOutstanding(step, context);
}

export function listApplicableOnboardingSteps(
  context: OnboardingContext
): readonly PendingOnboardingStep[] {
  return PENDING_STEP_PRIORITY.filter((step) =>
    isStepApplicable(step, context)
  );
}

export function listPendingOnboardingSteps(
  context: OnboardingContext
): readonly PendingOnboardingStep[] {
  return PENDING_STEP_PRIORITY.filter((step) => isStepPending(step, context));
}

export function resolvePendingOnboardingStep(
  context: OnboardingContext
): PendingOnboardingStep | null {
  return listPendingOnboardingSteps(context)[0] ?? null;
}

export function summarizeOnboardingCompletion(context: OnboardingContext): {
  completed: number;
  total: number;
} {
  const applicable = listApplicableOnboardingSteps(context);
  const outstanding = applicable.filter((step) =>
    isStepOutstanding(step, context)
  );
  return {
    completed: applicable.length - outstanding.length,
    total: applicable.length,
  };
}

export function phaseForPendingStep(
  step: PendingOnboardingStep
): OnboardingPhase {
  return PENDING_STEP_PHASE[step];
}
