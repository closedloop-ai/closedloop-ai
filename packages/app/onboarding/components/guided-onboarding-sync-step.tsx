"use client";

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { AlertCircle, Loader2 } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { DataSyncLevelPicker } from "../../shared/components/data-sync-level-picker";
import { SYNC_LEVEL_GROUP_LABEL } from "../../shared/lib/data-sync-copy";
import {
  GuidedOnboardingBackButton,
  GuidedOnboardingStepLayout,
} from "./guided-onboarding-step-layout";
import type { GuidedOnboardingPhaseSource } from "./guided-onboarding-types";
import { SYNC_CONSENT_LEVELS, type SyncConsentLevel } from "./sync-consent";

export function GuidedOnboardingSyncStep({
  annotation,
  brand,
  error,
  level,
  notice,
  onBack,
  onContinue,
  onLevelChange,
  saving,
}: {
  annotation?: ReactNode;
  brand: ReactNode;
  error: string | null;
  level: SyncConsentLevel | null;
  notice?: ReactNode;
  onBack?: () => void;
  onContinue: (level: SyncConsentLevel) => void;
  onLevelChange: (level: SyncConsentLevel) => void;
  saving: boolean;
}) {
  return (
    <GuidedOnboardingStepLayout
      annotation={annotation}
      body={
        <>
          {notice}
          {error === null ? null : (
            <Alert className="mt-7" variant="error">
              <AlertCircle />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DataSyncLevelPicker
            className={error === null ? "mt-7" : "mt-4"}
            label={SYNC_LEVEL_GROUP_LABEL}
            levels={SYNC_CONSENT_LEVELS}
            onSelect={onLevelChange}
            selected={level}
          />
        </>
      }
      brand={brand}
      description="Choose how much session data to sync to your team. You can change this later in Settings."
      eyebrow="Your data, your choice"
      footer={
        <>
          <GuidedOnboardingBackButton onBack={onBack} />
          <Button
            aria-busy={saving}
            className="w-full sm:w-56"
            data-analytics-sync-choice={level ?? ""}
            disabled={level === null || saving}
            onClick={() => {
              if (level !== null) {
                onContinue(level);
              }
            }}
            size="lg"
            type="button"
          >
            {saving ? <Loader2 className="animate-spin" /> : null}
            Continue
          </Button>
        </>
      }
      title="Choose what to sync"
    />
  );
}

export function selectSyncStepProps(
  source: GuidedOnboardingPhaseSource
): ComponentProps<typeof GuidedOnboardingSyncStep> {
  return {
    annotation: source.annotations[OnboardingPhase.SyncPolicy],
    brand: source.brand,
    error: source.syncError,
    level: source.syncLevel,
    notice: source.stepNotices?.[OnboardingPhase.SyncPolicy],
    onBack: source.onBack,
    onContinue: source.onContinueFromSync ?? source.onComplete,
    onLevelChange: source.onSyncLevelChange,
    saving: source.syncSaving,
  };
}
