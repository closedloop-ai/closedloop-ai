"use client";

import { PendingOnboardingStep } from "@repo/api/src/types/onboarding-phase";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import {
  CloudCogIcon,
  DownloadIcon,
  UserPlusIcon,
  UserRoundIcon,
} from "lucide-react";
import type { ComponentType, ReactNode, SVGProps } from "react";
import { GitHubLogo } from "../../shared/feature-flags/github-logo";

export const GETTING_STARTED_CARD_LABEL = "Getting started";

export const GETTING_STARTED_CARD_CLASS_NAME =
  "flex w-full flex-col gap-2 rounded-md border border-sidebar-border bg-sidebar-accent/55 p-2.5";

export const GETTING_STARTED_ACTION_CLASS_NAME =
  "w-full min-w-0 justify-center";

export const GETTING_STARTED_STEP_CONTENT: Record<
  PendingOnboardingStep,
  { icon: ComponentType<SVGProps<SVGSVGElement>>; label: string }
> = {
  [PendingOnboardingStep.ChooseSessionSync]: {
    icon: CloudCogIcon,
    label: "Choose session sync",
  },
  [PendingOnboardingStep.ConnectGitHub]: {
    icon: GitHubLogo,
    label: "Connect GitHub",
  },
  [PendingOnboardingStep.CreateAccount]: {
    icon: UserRoundIcon,
    label: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount],
  },
  [PendingOnboardingStep.DownloadDesktop]: {
    icon: DownloadIcon,
    label: "Download Desktop",
  },
  [PendingOnboardingStep.InviteTeam]: {
    icon: UserPlusIcon,
    label: "Invite teammates",
  },
};

export function listActionableOnboardingSteps(
  steps: readonly PendingOnboardingStep[],
  syncConsentReadSettled: boolean
): readonly PendingOnboardingStep[] {
  if (syncConsentReadSettled) {
    return steps;
  }
  return steps.filter(
    (step) => step !== PendingOnboardingStep.ChooseSessionSync
  );
}

export function GettingStartedCardShell({
  action,
  className,
  completed,
  total,
}: {
  action: ReactNode;
  className?: string;
  completed: number;
  total: number;
}) {
  return (
    <section
      aria-label={GETTING_STARTED_CARD_LABEL}
      className={cn(GETTING_STARTED_CARD_CLASS_NAME, className)}
      data-guided-getting-started=""
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-sidebar-foreground text-xs">
          {GETTING_STARTED_CARD_LABEL}
        </p>
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {completed}/{total}
        </p>
      </div>
      {action}
    </section>
  );
}

export function GettingStartedStepAction({
  disabled = false,
  onClick,
  step,
}: {
  disabled?: boolean;
  onClick?: () => void;
  step: PendingOnboardingStep;
}) {
  return (
    <Button
      className={GETTING_STARTED_ACTION_CLASS_NAME}
      disabled={disabled}
      onClick={onClick}
      size="sm"
      type="button"
    >
      <GettingStartedStepGlyph step={step} />
      <span className="truncate">
        {GETTING_STARTED_STEP_CONTENT[step].label}
      </span>
    </Button>
  );
}

export function GettingStartedStepGlyph({
  step,
}: {
  step: PendingOnboardingStep;
}) {
  const Icon = GETTING_STARTED_STEP_CONTENT[step].icon;
  return <Icon aria-hidden="true" className="size-4" />;
}
