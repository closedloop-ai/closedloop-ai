"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  DialogDescription,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { ScrollArea } from "@repo/design-system/components/ui/scroll-area";
import { cn } from "@repo/design-system/lib/utils";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

export function GuidedOnboardingStepLayout({
  annotation,
  persistentActions,
  body,
  brand,
  description,
  eyebrow,
  footer,
  fitContent = false,
  title,
}: {
  annotation?: ReactNode;
  persistentActions?: ReactNode;
  body?: ReactNode;
  brand: ReactNode;
  description: ReactNode;
  eyebrow?: string;
  footer: ReactNode;
  fitContent?: boolean;
  title: ReactNode;
}) {
  const scrollContent = (
    <>
      <div className="h-7 w-fit">{brand}</div>
      <div className="mt-14 w-full">
        {eyebrow === undefined ? null : (
          <p className="font-semibold text-primary text-xs uppercase tracking-wider">
            {eyebrow}
          </p>
        )}
        <div className="relative">
          <GuidedOnboardingPhaseHeading className="mt-3 font-semibold text-3xl tracking-tight">
            {title}
          </GuidedOnboardingPhaseHeading>
          {annotation}
        </div>
        <DialogDescription asChild>
          <div className="mt-4 w-full text-base leading-7">{description}</div>
        </DialogDescription>
        {body}
      </div>
    </>
  );
  return (
    <div
      className={cn(
        GUIDED_ONBOARDING_STEP_BODY_CLASS,
        fitContent && "h-auto shrink"
      )}
      data-fit-content={fitContent || undefined}
    >
      {fitContent ? (
        <ScrollArea
          className="[&>[data-slot=scroll-area-viewport]>div]:block! flex min-h-0 shrink flex-col [&>[data-slot=scroll-area-viewport]]:h-auto [&>[data-slot=scroll-area-viewport]]:min-h-0 [&>[data-slot=scroll-area-viewport]]:flex-1"
          type="auto"
        >
          <div className="px-7 sm:px-10">{scrollContent}</div>
        </ScrollArea>
      ) : (
        <div className={GUIDED_ONBOARDING_STEP_SCROLL_CLASS}>
          {scrollContent}
        </div>
      )}
      {persistentActions ? (
        <div className="shrink-0 px-7 sm:px-10">{persistentActions}</div>
      ) : null}
      <div
        className={cn(
          GUIDED_ONBOARDING_STEP_FOOTER_CLASS,
          persistentActions && "mt-3 sm:mt-3"
        )}
      >
        {footer}
      </div>
    </div>
  );
}

export function GuidedOnboardingBackButton({
  className = "w-full sm:w-56",
  disabled = false,
  onBack,
}: {
  className?: string;
  disabled?: boolean;
  onBack?: () => void;
}) {
  if (!onBack) {
    return null;
  }

  return (
    <Button
      className={cn(className, "justify-start px-0")}
      disabled={disabled}
      onClick={onBack}
      size="lg"
      type="button"
      variant="ghost"
    >
      <ArrowLeftIcon />
      Back
    </Button>
  );
}

export function GuidedOnboardingPrimaryPlaceholder({
  className,
}: {
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("h-10 w-full shrink-0 sm:w-56", className)}
      data-slot="ftue-primary-action-placeholder"
    />
  );
}

export function GuidedOnboardingPhaseHeading({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <DialogTitle className={className}>{children}</DialogTitle>;
}

export const GUIDED_ONBOARDING_STEP_BODY_CLASS =
  "flex h-full min-h-0 flex-col py-7 sm:py-10";

export const GUIDED_ONBOARDING_STEP_SCROLL_CLASS =
  "flex min-h-0 flex-1 flex-col overflow-y-auto px-7 sm:px-10";

export const GUIDED_ONBOARDING_STEP_FOOTER_CLASS =
  "mt-7 flex shrink-0 flex-col-reverse items-stretch gap-2 px-7 sm:mt-10 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-10";

export const GUIDED_ONBOARDING_STEP_SINGLE_ACTION_FOOTER_CLASS =
  "mt-7 flex shrink-0 justify-end px-7 sm:mt-10 sm:px-10";
