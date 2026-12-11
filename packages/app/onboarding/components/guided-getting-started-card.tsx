"use client";

import { OnboardingCtaId } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  KnownFlag,
  type OnboardingHost,
  OnboardingPhase,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { useState } from "react";
import { useGuidedGettingStartedView } from "../hooks/use-guided-getting-started-view";
import { useGuidedOnboardingTransition } from "../hooks/use-guided-onboarding";
import { useOnboardingCtaAnalytics } from "../hooks/use-onboarding-analytics";
import type { GuidedOnboardingRun } from "../lib/guided-onboarding-run";
import {
  GETTING_STARTED_CARD_CLASS_NAME,
  GETTING_STARTED_CARD_LABEL,
  GettingStartedCardShell,
  GettingStartedStepAction,
} from "./getting-started-card-shell";

export type GuidedGettingStartedCardProps = {
  host: OnboardingHost;
  analysisStarted: boolean;
  className?: string;

  run?: GuidedOnboardingRun;
  syncConsentReadSettled?: boolean;
  syncConsentRecorded?: KnownFlag;
};

export function GuidedGettingStartedCard({
  host,
  analysisStarted,
  className,
  run,
  syncConsentReadSettled = true,
  syncConsentRecorded = KnownFlag.Unknown,
}: GuidedGettingStartedCardProps) {
  const view = useGuidedGettingStartedView({
    analysisStarted,
    host,
    run,
    syncConsentReadSettled,
    syncConsentRecorded,
  });
  const { captureCtaClick } = useOnboardingCtaAnalytics();
  const transition = useGuidedOnboardingTransition({
    analysisStarted,
    experienceVariant: WorkspaceExperience.V2,
    host,
    syncConsentRecorded,
  });

  const [postedAgainst, setPostedAgainst] =
    useState<GuidedOnboardingSnapshot | null>(null);

  if (view.kind === "loading") {
    return (
      <section
        aria-label={GETTING_STARTED_CARD_LABEL}
        className={cn(GETTING_STARTED_CARD_CLASS_NAME, className)}
      >
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-full" />
      </section>
    );
  }
  if (view.kind === "hidden") {
    return null;
  }
  const projection = view;

  return (
    <GettingStartedCardShell
      action={
        <GettingStartedStepAction
          disabled={
            run ? postedAgainst === projection.snapshot : transition.isPending
          }
          onClick={() => {
            if (projection.step === PendingOnboardingStep.InviteTeam) {
              captureCtaClick({
                ctaId: OnboardingCtaId.GettingStartedInvite,
                step: OnboardingPhase.Ready,
              });
            }
            const event = {
              step: projection.step,
              type: OnboardingEvent.ResumePendingStep,
            } as const;
            if (run) {
              setPostedAgainst(projection.snapshot);
              run.postTransition(projection.snapshot, event, {
                onSettled: () => setPostedAgainst(null),
              });
              return;
            }
            transition.mutate({ event, snapshot: projection.snapshot });
          }}
          step={projection.step}
        />
      }
      className={className}
      completed={projection.completed}
      total={projection.total}
    />
  );
}
