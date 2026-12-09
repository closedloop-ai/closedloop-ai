"use client";

import { ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY } from "@repo/api/src/types/onboarding-source-ratio-unavailable-flag";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import {
  Progress,
  ProgressTone,
} from "@repo/design-system/components/ui/progress";
import {
  CheckIcon,
  CircleIcon,
  CircleSlashIcon,
  SearchIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import {
  formatBytes,
  formatNumber,
  KPI_NO_VALUE,
} from "../../shared/lib/format-utils";
import {
  getSourceProgressPercent,
  type OnboardingAnalysisEstimate,
  OnboardingAnalysisEstimateStatus,
  type OnboardingAnalysisProgress,
  OnboardingAnalysisProgressStatus,
  OnboardingProgressOperand,
  type OnboardingSessionDiscovery,
  type OnboardingSessionSource,
  type OnboardingSourceDetection,
} from "./guided-onboarding-data";
import {
  GuidedOnboardingBackButton,
  GuidedOnboardingStepLayout,
} from "./guided-onboarding-step-layout";
import type { GuidedOnboardingPhaseSource } from "./guided-onboarding-types";

export function GuidedOnboardingAnalysisStep({
  analysisStarted,
  brand,
  discovery,
  onBack,
  onContinue,
  progress,
}: {
  analysisStarted: boolean;
  brand: ReactNode;
  discovery: OnboardingSessionDiscovery;
  onBack?: () => void;
  onContinue: () => void;
  progress: OnboardingAnalysisProgress;
}) {
  const percent = measuredPercent(progress);
  const ready = percent !== null && percent >= 100;
  const withheld = withheldOperand(progress);

  return (
    <GuidedOnboardingStepLayout
      body={
        <>
          <div className="mt-8">
            <Progress
              aria-label="Overall import progress"
              className="h-2.5"
              paused={withheld !== null}
              sweep={!(ready || withheld !== null)}
              tone={
                percent === null ? ProgressTone.Neutral : ProgressTone.Default
              }
              value={percent ?? undefined}
            />
            <div className="mt-2 flex justify-between font-medium text-muted-foreground text-xs tabular-nums">
              <span>{getProgressLabel(percent, withheld)}</span>
              <span>{getSessionsFoundLabel(discovery)}</span>
            </div>
          </div>
          <div className="mt-8 rounded-xl border bg-muted/20 p-5">
            <SourceList discovery={discovery} />
          </div>
        </>
      }
      brand={brand}
      description={getAnalysisDescription(discovery, ready)}
      eyebrow="Session discovery"
      footer={
        <>
          <GuidedOnboardingBackButton onBack={onBack} />
          <Button
            className="w-full sm:w-56"
            disabled={!analysisStarted}
            onClick={onContinue}
            size="lg"
            type="button"
          >
            Continue
          </Button>
        </>
      }
      title={getAnalysisTitle(discovery, ready)}
    />
  );
}

function SourceList({ discovery }: { discovery: OnboardingSessionDiscovery }) {
  if (discovery.status === "unknown" || discovery.sources.length === 0) {
    return (
      <EmptyState
        description="Each tool appears here with its own counts once the scan reports them."
        icon={SearchIcon}
        size="compact"
        title="No session sources reported yet"
      />
    );
  }

  return (
    <div className="space-y-5">
      {discovery.sources.map((source) => (
        <SourceProgress key={source.label} source={source} />
      ))}
    </div>
  );
}

function SourceProgress({ source }: { source: OnboardingSessionSource }) {
  const explainUnavailableRatio = useFeatureFlagEnabledOptional(
    ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY
  );
  const { detection, label } = source;
  const percent = getSourceProgressPercent(detection);
  const detected = detection.status === "detected";
  const complete = percent !== null && percent >= 100;
  const withheld = isAnalyzedWithheld(detection);
  const unmeasured = detected && percent === null;
  const presentation = explainUnavailableRatio
    ? explainedSourcePresentation(detection, label, complete)
    : shippedSourcePresentation(detection, label, complete);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[120px_1fr_auto] sm:gap-4">
      <div className="flex items-center gap-2 font-medium text-sm">
        {presentation.icon}
        {label}
      </div>
      <Progress
        aria-label={presentation.barName}
        className="order-3 col-span-2 h-1.5 sm:order-none sm:col-span-1"
        paused={withheld}
        sweep={detected && !complete && !withheld}
        tone={sourceTone(complete, unmeasured, detected)}
        value={sourceBarValue(percent, detected)}
      />
      <span className={presentation.statusClassName}>
        {presentation.statusLabel}
      </span>
    </div>
  );
}

function sourceTone(
  complete: boolean,
  unmeasured: boolean,
  detected: boolean
): ProgressTone {
  if (complete) {
    return ProgressTone.Success;
  }
  if (unmeasured || !detected) {
    return ProgressTone.Neutral;
  }
  return ProgressTone.Default;
}

function sourceBarValue(
  percent: number | null,
  detected: boolean
): number | undefined {
  if (!detected) {
    return 0;
  }
  return percent ?? undefined;
}

function measuredPercent(progress: OnboardingAnalysisProgress): number | null {
  return progress.status === OnboardingAnalysisProgressStatus.Measured
    ? progress.percent
    : null;
}

function getSourceStatusLabel(detection: OnboardingSourceDetection): string {
  if (detection.status === "detected") {
    const found = `${formatNumber(detection.found)} found`;
    if (detection.analyzed !== null) {
      return `${found} · ${formatNumber(detection.analyzed)} analyzed`;
    }
    return isAnalyzedWithheld(detection)
      ? `${found} · ${ANALYZED_UNAVAILABLE_LABEL}`
      : found;
  }
  return "Not detected";
}

function getSessionsFoundLabel(discovery: OnboardingSessionDiscovery): string {
  if (discovery.status === "unknown" || discovery.sessionsFound === null) {
    return "Session count unavailable";
  }
  return `${formatNumber(discovery.sessionsFound)} sessions found`;
}

const AWAITING_SCAN_DESCRIPTION =
  "Session counts, sizes, and the time estimate will appear here once the scan reports them. You can start using Closedloop in the meantime.";

const FINISHED_WITHOUT_COUNT_DESCRIPTION =
  "The import finished. Session counts and sources will appear here once the scan reports them.";

function getAnalysisDescription(
  discovery: OnboardingSessionDiscovery,
  ready: boolean
): string {
  if (discovery.status === "unknown") {
    return ready
      ? FINISHED_WITHOUT_COUNT_DESCRIPTION
      : AWAITING_SCAN_DESCRIPTION;
  }
  const { logBytes, sessionsFound } = discovery;
  if (ready) {
    return sessionsFound === null
      ? FINISHED_WITHOUT_COUNT_DESCRIPTION
      : `All ${formatNumber(sessionsFound)} local sessions have been analyzed and your dashboard is up to date.`;
  }
  if (logBytes === null || sessionsFound === null) {
    return AWAITING_SCAN_DESCRIPTION;
  }
  const found = `We found ${formatBytes(logBytes)} of logs across ${formatNumber(sessionsFound)} local sessions.`;
  const estimate = getEstimateSentence(discovery.estimate);
  const background =
    "You can start using Closedloop while we continue analyzing your logs in the background.";
  return estimate === ""
    ? `${found} ${background}`
    : `${found} ${estimate} ${background}`;
}

function getEstimateSentence(estimate: OnboardingAnalysisEstimate): string {
  if (estimate.status !== OnboardingAnalysisEstimateStatus.Measured) {
    return "";
  }
  return `Full analysis is estimated to take ${formatEstimatedMinutes(estimate.remainingMinutes)}.`;
}

function formatEstimatedMinutes(minutes: number): string {
  const whole = Math.max(1, Math.round(minutes));
  return `${formatNumber(whole)} ${whole === 1 ? "minute" : "minutes"}`;
}

function getAnalysisTitle(
  discovery: OnboardingSessionDiscovery,
  ready: boolean
): string {
  if (discovery.status === "unknown") {
    return "No sessions reported yet.";
  }
  return ready ? "Session analysis complete." : "Session analysis started.";
}

export const ANALYZED_UNAVAILABLE_LABEL = "Analyzed count unavailable";

const PROGRESS_OPERAND_LABEL: Record<OnboardingProgressOperand, string> = {
  [OnboardingProgressOperand.AnalyzedSessions]: ANALYZED_UNAVAILABLE_LABEL,
};

function withheldOperand(
  progress: OnboardingAnalysisProgress
): OnboardingProgressOperand | null {
  return progress.status === OnboardingAnalysisProgressStatus.Unavailable
    ? progress.missing
    : null;
}

function getProgressLabel(
  percent: number | null,
  withheld: OnboardingProgressOperand | null
): string {
  if (percent !== null) {
    return `${percent}%`;
  }
  return withheld === null ? KPI_NO_VALUE : PROGRESS_OPERAND_LABEL[withheld];
}

function isAnalyzedWithheld(detection: OnboardingSourceDetection): boolean {
  return detection.status === "detected" && detection.analyzedWithheld === true;
}

export function selectAnalysisStepProps(
  source: GuidedOnboardingPhaseSource
): ComponentProps<typeof GuidedOnboardingAnalysisStep> {
  return {
    analysisStarted: source.analysisStarted,
    brand: source.brand,
    discovery: source.discovery,
    onBack: source.onBack,
    onContinue: source.onContinue ?? source.onComplete,
    progress: source.progress,
  };
}

export const RATIO_UNAVAILABLE_LABEL = "Percentage unavailable";

type SourceRowPresentation = {
  readonly barName: string | undefined;
  readonly icon: ReactNode;
  readonly statusClassName: string;
  readonly statusLabel: string;
};

export const SHIPPED_STATUS_CLASS =
  "text-right text-muted-foreground text-xs tabular-nums sm:min-w-36";

export const EXPLAINED_STATUS_CLASS =
  "order-2 col-span-2 text-muted-foreground text-xs tabular-nums sm:order-none sm:col-span-1 sm:w-48 sm:text-right";

function SourceGlyph({
  complete,
  detected,
}: {
  complete: boolean;
  detected: boolean;
}) {
  if (complete) {
    return <CheckIcon className="size-4 text-success" />;
  }
  if (detected) {
    return <CircleIcon className="size-3 fill-primary text-primary" />;
  }
  return <CircleIcon className="size-3 text-muted-foreground" />;
}

function shippedSourcePresentation(
  detection: OnboardingSourceDetection,
  label: string,
  complete: boolean
): SourceRowPresentation {
  const detected = detection.status === "detected";
  return {
    barName: detected ? `${label} import progress` : undefined,
    icon: <SourceGlyph complete={complete} detected={detected} />,
    statusClassName: SHIPPED_STATUS_CLASS,
    statusLabel: getSourceStatusLabel(detection),
  };
}

function explainedSourcePresentation(
  detection: OnboardingSourceDetection,
  label: string,
  complete: boolean
): SourceRowPresentation {
  if (isAnalyzedWithheld(detection)) {
    return {
      barName: `${label} ${withheldShortfall(detection).toLowerCase()}`,
      icon: <CircleSlashIcon className="size-4 text-muted-foreground" />,
      statusClassName: EXPLAINED_STATUS_CLASS,
      statusLabel: explainedSourceStatusLabel(detection),
    };
  }
  return {
    ...shippedSourcePresentation(detection, label, complete),
    statusClassName: EXPLAINED_STATUS_CLASS,
  };
}

function explainedSourceStatusLabel(
  detection: OnboardingSourceDetection
): string {
  const stated = getSourceStatusLabel(detection);
  if (withheldShortfall(detection) === RATIO_UNAVAILABLE_LABEL) {
    return `${stated} · ${RATIO_UNAVAILABLE_LABEL}`;
  }
  return stated;
}

function withheldShortfall(detection: OnboardingSourceDetection): string {
  if (detection.status === "detected" && detection.analyzed !== null) {
    return RATIO_UNAVAILABLE_LABEL;
  }
  return ANALYZED_UNAVAILABLE_LABEL;
}
