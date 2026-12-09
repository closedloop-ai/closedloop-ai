import {
  type AppTelemetry,
  AppTelemetrySchema,
  OnboardingAnalyticsAction,
  type OnboardingAnalyticsDropReason,
  OnboardingAnalyticsOriginalEvent,
  OnboardingAnalyticsStep,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { OnboardingAnalyticsEvent } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";

export const ONBOARDING_DISCARD_EVENT_NAME =
  "onboarding_analytics.event_dropped";
export const ONBOARDING_DISCARD_LOGGER_NAME =
  "closedloop-desktop-onboarding-discard";

export type DesktopOnboardingDiscardEventInput = {
  reason: OnboardingAnalyticsDropReason;
  originalEvent: string;
  step: string | null;
  flowId: string | null;
  queueAgeMs: number;
};

export type DesktopOnboardingDiscardRecord = {
  name: string;
  attributes: AppTelemetry;
};

export function buildOnboardingDiscardRecord(
  input: DesktopOnboardingDiscardEventInput
): DesktopOnboardingDiscardRecord {
  const originalEvent = lookup(ORIGINAL_EVENT, input.originalEvent);
  const step = lookup(STEP, input.step);
  const { shape } = AppTelemetrySchema;
  const flowId = shape[TelemetryAttribute.OnboardingAnalyticsFlowId].safeParse(
    input.flowId ?? undefined
  );
  const queueAge = shape[TelemetryAttribute.DurationMs].safeParse(
    input.queueAgeMs
  );
  return {
    name: ONBOARDING_DISCARD_EVENT_NAME,
    attributes: AppTelemetrySchema.parse({
      [TelemetryAttribute.OnboardingAnalyticsAction]:
        OnboardingAnalyticsAction.EventDropped,
      [TelemetryAttribute.OnboardingAnalyticsReason]: input.reason,
      ...(originalEvent && {
        [TelemetryAttribute.OnboardingAnalyticsOriginalEvent]: originalEvent,
      }),
      ...(step && { [TelemetryAttribute.OnboardingAnalyticsStep]: step }),
      ...(flowId.data && {
        [TelemetryAttribute.OnboardingAnalyticsFlowId]: flowId.data,
      }),
      ...(queueAge.success && {
        [TelemetryAttribute.DurationMs]: queueAge.data,
      }),
    }),
  };
}

const ORIGINAL_EVENT: Record<
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsOriginalEvent
> = {
  [OnboardingAnalyticsEvent.FlowStarted]:
    OnboardingAnalyticsOriginalEvent.FlowStarted,
  [OnboardingAnalyticsEvent.StepViewed]:
    OnboardingAnalyticsOriginalEvent.StepViewed,
  [OnboardingAnalyticsEvent.StepCompleted]:
    OnboardingAnalyticsOriginalEvent.StepCompleted,
  [OnboardingAnalyticsEvent.StepFailed]:
    OnboardingAnalyticsOriginalEvent.StepFailed,
  [OnboardingAnalyticsEvent.StepSkipped]:
    OnboardingAnalyticsOriginalEvent.StepSkipped,
  [OnboardingAnalyticsEvent.StepBack]:
    OnboardingAnalyticsOriginalEvent.StepBack,
  [OnboardingAnalyticsEvent.CtaClicked]:
    OnboardingAnalyticsOriginalEvent.CtaClicked,
  [OnboardingAnalyticsEvent.FlowCompleted]:
    OnboardingAnalyticsOriginalEvent.FlowCompleted,
  [OnboardingAnalyticsEvent.TourStarted]:
    OnboardingAnalyticsOriginalEvent.TourStarted,
  [OnboardingAnalyticsEvent.TourStepViewed]:
    OnboardingAnalyticsOriginalEvent.TourStepViewed,
  [OnboardingAnalyticsEvent.TourCompleted]:
    OnboardingAnalyticsOriginalEvent.TourCompleted,
  [OnboardingAnalyticsEvent.TourSkipped]:
    OnboardingAnalyticsOriginalEvent.TourSkipped,
  [OnboardingAnalyticsEvent.ChecklistItemCompleted]:
    OnboardingAnalyticsOriginalEvent.ChecklistItemCompleted,
  [OnboardingAnalyticsEvent.ChecklistCompleted]:
    OnboardingAnalyticsOriginalEvent.ChecklistCompleted,
  [OnboardingAnalyticsEvent.PageViewed]:
    OnboardingAnalyticsOriginalEvent.PageViewed,
  [OnboardingAnalyticsEvent.ButtonClicked]:
    OnboardingAnalyticsOriginalEvent.ButtonClicked,
};

const STEP: Record<OnboardingPhase, OnboardingAnalyticsStep> = {
  [OnboardingPhase.Welcome]: OnboardingAnalyticsStep.Welcome,
  [OnboardingPhase.SessionDiscovery]: OnboardingAnalyticsStep.SessionDiscovery,
  [OnboardingPhase.Account]: OnboardingAnalyticsStep.Account,
  [OnboardingPhase.CreateOrganization]:
    OnboardingAnalyticsStep.CreateOrganization,
  [OnboardingPhase.ChooseOrganization]:
    OnboardingAnalyticsStep.ChooseOrganization,
  [OnboardingPhase.SyncPolicy]: OnboardingAnalyticsStep.SyncPolicy,
  [OnboardingPhase.InviteTeam]: OnboardingAnalyticsStep.InviteTeam,
  [OnboardingPhase.DownloadDesktop]: OnboardingAnalyticsStep.DownloadDesktop,
  [OnboardingPhase.ConnectGitHub]: OnboardingAnalyticsStep.ConnectGitHub,
  [OnboardingPhase.DashboardAvailable]:
    OnboardingAnalyticsStep.DashboardAvailable,
  [OnboardingPhase.DashboardTour]: OnboardingAnalyticsStep.DashboardTour,
  [OnboardingPhase.Ready]: OnboardingAnalyticsStep.Ready,
};

function lookup<T>(table: Record<string, T>, key: string | null): T | null {
  return key !== null && Object.hasOwn(table, key) ? table[key] : null;
}
