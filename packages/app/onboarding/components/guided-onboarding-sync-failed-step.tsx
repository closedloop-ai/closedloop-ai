"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { LoaderIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { GuidedOnboardingSnapshotReadFailure } from "../lib/guided-onboarding-run";
import { GuidedOnboardingStepLayout } from "./guided-onboarding-step-layout";
import { ONBOARDING_RETRY_COPY } from "./onboarding-retry-copy";

/** The operator's own phrase (ISS-14790, Saffi Hingorani 2026-12-01). */
const SYNC_FAILED_TITLE = "Failed sync";

/**
 * Shown in the locked wizard when the onboarding snapshot could not be read and
 * none is cached. The title is the operator's phrase; Retry reuses the shared
 * onboarding retry pair, and `aria-disabled` keeps focus on the control while a
 * retry is in flight.
 */
export function GuidedOnboardingSyncFailedStep({
  brand,
  onRetry,
  retrying,
}: GuidedOnboardingSnapshotReadFailure & { brand: ReactNode }) {
  return (
    <GuidedOnboardingStepLayout
      brand={brand}
      description={null}
      footer={
        <Button
          aria-disabled={retrying}
          className="w-full aria-disabled:opacity-50 sm:w-56"
          onClick={retrying ? undefined : onRetry}
          size="lg"
          type="button"
        >
          {retrying ? <LoaderIcon className="animate-spin" /> : null}
          {retrying
            ? ONBOARDING_RETRY_COPY.retryingLabel
            : ONBOARDING_RETRY_COPY.retryLabel}
        </Button>
      }
      title={SYNC_FAILED_TITLE}
    />
  );
}
