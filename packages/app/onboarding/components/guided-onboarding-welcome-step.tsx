"use client";

import { OnboardingCtaId } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { Button } from "@repo/design-system/components/ui/button";
import { DialogDescription } from "@repo/design-system/components/ui/dialog";
import type { ComponentProps, ReactNode } from "react";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import { useOnboardingCtaAnalytics } from "../hooks/use-onboarding-analytics";
import {
  ANALYZED_SESSION_SOURCES,
  ANALYZED_SESSION_SOURCES_WITHOUT_GROK,
  formatAnalyzedSessionSources,
} from "../lib/analyzed-session-sources";
import {
  GUIDED_ONBOARDING_STEP_BODY_CLASS,
  GUIDED_ONBOARDING_STEP_SCROLL_CLASS,
  GUIDED_ONBOARDING_STEP_SINGLE_ACTION_FOOTER_CLASS,
  GuidedOnboardingPhaseHeading,
} from "./guided-onboarding-step-layout";
import type { GuidedOnboardingPhaseSource } from "./guided-onboarding-types";
import {
  DESKTOP_WELCOME_CTA_LABEL,
  WEB_WELCOME_CTA_LABEL,
  WELCOME_PRIVACY_LABEL,
  WELCOME_PRIVACY_POLICY_LINK_LABEL,
  WELCOME_WHAT_WE_DO_LABEL,
  welcomePrivacyCopy,
  welcomeWhatWeDoCopy,
} from "./guided-onboarding-welcome-copy";

export function GuidedOnboardingWelcomeStep({
  annotation,
  brand,
  desktopMode,
  onStart,
  privacyHref,
}: {
  annotation?: ReactNode;
  brand: ReactNode;
  desktopMode: boolean;
  onStart: () => void;
  privacyHref: string;
}) {
  const { captureCtaClick } = useOnboardingCtaAnalytics();
  const analyzedSources = formatAnalyzedSessionSources(
    useFeatureFlagEnabledOptional(GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY)
      ? ANALYZED_SESSION_SOURCES
      : ANALYZED_SESSION_SOURCES_WITHOUT_GROK
  );
  return (
    <div className={GUIDED_ONBOARDING_STEP_BODY_CLASS}>
      <div className={GUIDED_ONBOARDING_STEP_SCROLL_CLASS}>
        <div className="h-7 w-fit">{brand}</div>
        <div className="mt-14 w-full">
          <p className="font-semibold text-primary text-xs uppercase tracking-wider">
            Welcome to Closedloop
          </p>
          <div className="relative">
            <GuidedOnboardingPhaseHeading className="mt-3 font-semibold text-3xl tracking-tight">
              Discover how you (and your team) build with AI.
            </GuidedOnboardingPhaseHeading>
            {annotation}
          </div>
          <DialogDescription className="mt-4 min-h-14 w-full text-base leading-7">
            <span className="block">
              <strong className="font-semibold text-foreground">
                {WELCOME_WHAT_WE_DO_LABEL}
              </strong>{" "}
              {welcomeWhatWeDoCopy(analyzedSources)}
            </span>
            <span className="relative mt-4 block">
              <strong className="font-semibold text-foreground">
                {WELCOME_PRIVACY_LABEL}
              </strong>{" "}
              {welcomePrivacyCopy(analyzedSources)}{" "}
              <a
                className="text-muted-foreground underline decoration-muted-foreground/40 underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground/60"
                href={privacyHref}
                onClick={() =>
                  captureCtaClick({
                    ctaId: OnboardingCtaId.PrivacyPolicy,
                    step: OnboardingPhase.Welcome,
                  })
                }
                rel="noreferrer"
                target="_blank"
              >
                {WELCOME_PRIVACY_POLICY_LINK_LABEL}
              </a>
            </span>
          </DialogDescription>
        </div>
      </div>
      <div className={GUIDED_ONBOARDING_STEP_SINGLE_ACTION_FOOTER_CLASS}>
        <Button className="w-56" onClick={onStart} size="lg" type="button">
          {desktopMode ? DESKTOP_WELCOME_CTA_LABEL : WEB_WELCOME_CTA_LABEL}
        </Button>
      </div>
    </div>
  );
}

export function selectWelcomeStepProps(
  source: GuidedOnboardingPhaseSource
): ComponentProps<typeof GuidedOnboardingWelcomeStep> {
  return {
    annotation: source.annotations[OnboardingPhase.Welcome],
    brand: source.brand,
    desktopMode: source.desktopMode,
    onStart: source.onStart ?? source.onComplete,
    privacyHref: source.privacyHref,
  };
}
