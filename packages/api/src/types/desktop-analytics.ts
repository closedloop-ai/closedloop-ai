import { z } from "zod";
import type { JsonValue } from "./common";
import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
} from "./onboarding-analytics.ts";
import { SurfaceAnalyticsEvent } from "./surface-analytics.ts";

export const DESKTOP_ANALYTICS_SOCKET_EVENT = "desktop.analytics" as const;

export const DESKTOP_ANALYTICS_STRING_MAX_LENGTH = 512;

export const DesktopAnalyticsAckReason = {
  FeatureDisabled: "feature_disabled",
  AnalyticsUnavailable: "analytics_unavailable",
  RateLimited: "rate_limited",
  ValidationFailed: "validation_failed",
  CaptureFailed: "capture_failed",
} as const;

export type DesktopAnalyticsAckReason =
  (typeof DesktopAnalyticsAckReason)[keyof typeof DesktopAnalyticsAckReason];

export type DesktopAnalyticsAck =
  | { accepted: true; aliased?: boolean }
  | { accepted: false; reason: DesktopAnalyticsAckReason };

const ONBOARDING_WIRE_EVENTS = {
  FlowStarted: OnboardingAnalyticsEvent.FlowStarted,
  StepViewed: OnboardingAnalyticsEvent.StepViewed,
  StepCompleted: OnboardingAnalyticsEvent.StepCompleted,
  StepFailed: OnboardingAnalyticsEvent.StepFailed,
  StepSkipped: OnboardingAnalyticsEvent.StepSkipped,
  StepBack: OnboardingAnalyticsEvent.StepBack,
  CtaClicked: OnboardingAnalyticsEvent.CtaClicked,
  FlowCompleted: OnboardingAnalyticsEvent.FlowCompleted,
  TourStarted: OnboardingAnalyticsEvent.TourStarted,
  TourStepViewed: OnboardingAnalyticsEvent.TourStepViewed,
  TourCompleted: OnboardingAnalyticsEvent.TourCompleted,
  TourSkipped: OnboardingAnalyticsEvent.TourSkipped,
  ChecklistItemCompleted: OnboardingAnalyticsEvent.ChecklistItemCompleted,
  ChecklistCompleted: OnboardingAnalyticsEvent.ChecklistCompleted,
  PageViewed: OnboardingAnalyticsEvent.PageViewed,
  ButtonClicked: OnboardingAnalyticsEvent.ButtonClicked,
} as const satisfies Record<
  keyof typeof OnboardingAnalyticsEvent,
  OnboardingAnalyticsEvent
>;

export const DesktopAnalyticsEventName = {
  AgentSessionSyncBatchFailed: "agent_session_sync_batch_failed",
  CommandInitiated: "command_initiated",
  CommandStarted: "command_started",
  CommandCompleted: "command_completed",
  CommandFailed: "command_failed",
  ApprovalRequested: "approval_requested",
  ApprovalResolved: "approval_resolved",
  DesktopConnectionEstablished: "desktop_connection_established",
  DesktopReconnectionResumed: "desktop_reconnection_resumed",
  DesktopConnectionDegraded: "desktop_connection_degraded",
  DesktopConnectionLost: "desktop_connection_lost",
  DesktopPopUnavailable: "desktop_pop_unavailable",
  PluginUpdateAttempted: "plugin_update_attempted",
  PluginUpdateSucceeded: "plugin_update_succeeded",
  PluginUpdateFailed: "plugin_update_failed",
  SandboxBlockedOperation: "sandbox_blocked_operation",
  HealthcheckFailureDetected: "healthcheck.failure_detected",
  HealthcheckFailurePersistent: "healthcheck.failure_persistent",
  HealthcheckRecovered: "healthcheck.recovered",
  SharedComponentRendered: SurfaceAnalyticsEvent.SharedComponentRendered,
  GridviewRolloutDecision: SurfaceAnalyticsEvent.GridviewRolloutDecision,
  ...ONBOARDING_WIRE_EVENTS,
} as const;

export type DesktopAnalyticsEventName =
  (typeof DesktopAnalyticsEventName)[keyof typeof DesktopAnalyticsEventName];

export type DesktopAnalyticsPayload = {
  event: DesktopAnalyticsEventName;
  properties: Record<string, JsonValue>;
  occurredAt: string;
  distinctId?: string;
};

export const DesktopAnalyticsAttributionModel = {
  GatewayOwner: "gateway_owner",
  PreAuthDistinctId: "preauth_distinct_id",
} as const;

export type DesktopAnalyticsAttributionModel =
  (typeof DesktopAnalyticsAttributionModel)[keyof typeof DesktopAnalyticsAttributionModel];

export const desktopAnalyticsCaptureResponseValidator = z.object({
  captured: z.literal(true),
  aliased: z.boolean().optional(),
});
export type DesktopAnalyticsCaptureResponse = z.infer<
  typeof desktopAnalyticsCaptureResponseValidator
>;

export const desktopAnalyticsCaptureApiResultValidator = z.union([
  z.object({
    success: z.literal(true),
    data: desktopAnalyticsCaptureResponseValidator,
  }),
  z
    .object({
      success: z.literal(false),
      error: z.string(),
    })
    .passthrough(),
]);

export type DesktopAnalyticsCaptureApiResult = z.infer<
  typeof desktopAnalyticsCaptureApiResultValidator
>;

const ONBOARDING_WIRE_PROPERTY_KEYS = {
  Surface: OnboardingAnalyticsProperty.Surface,
  FlowId: OnboardingAnalyticsProperty.FlowId,
  FirstOrgUser: OnboardingAnalyticsProperty.FirstOrgUser,
  StepIndex: OnboardingAnalyticsProperty.StepIndex,
  Step: OnboardingAnalyticsProperty.Step,
  FromStep: OnboardingAnalyticsProperty.FromStep,
  EntryPoint: OnboardingAnalyticsProperty.EntryPoint,
  SkipAvailable: OnboardingAnalyticsProperty.SkipAvailable,
  DeviceId: OnboardingAnalyticsProperty.DeviceId,
  DurationSeconds: OnboardingAnalyticsProperty.DurationSeconds,
  StepsSkipped: OnboardingAnalyticsProperty.StepsSkipped,
  CtaId: OnboardingAnalyticsProperty.CtaId,
  SessionsFoundCount: OnboardingAnalyticsProperty.SessionsFoundCount,
  HarnessesDetectedCount: OnboardingAnalyticsProperty.HarnessesDetectedCount,
  HarnessesDetected: OnboardingAnalyticsProperty.HarnessesDetected,
  AccountProvider: OnboardingAnalyticsProperty.AccountProvider,
  AccountMode: OnboardingAnalyticsProperty.AccountMode,
  FailureReason: OnboardingAnalyticsProperty.FailureReason,
  OrgMembership: OnboardingAnalyticsProperty.OrgMembership,
  SyncPolicyChoice: OnboardingAnalyticsProperty.SyncPolicyChoice,
  InvitesSentCount: OnboardingAnalyticsProperty.InvitesSentCount,
  DownloadClicked: OnboardingAnalyticsProperty.DownloadClicked,
  GitHubConnected: OnboardingAnalyticsProperty.GitHubConnected,
  TourSource: OnboardingAnalyticsProperty.TourSource,
  TourStepId: OnboardingAnalyticsProperty.TourStepId,
  TourStepIndex: OnboardingAnalyticsProperty.TourStepIndex,
  TourStepsViewedCount: OnboardingAnalyticsProperty.TourStepsViewedCount,
  AtTourStepIndex: OnboardingAnalyticsProperty.AtTourStepIndex,
  AtTourStepId: OnboardingAnalyticsProperty.AtTourStepId,
  ItemId: OnboardingAnalyticsProperty.ItemId,
  ItemsCompletedCount: OnboardingAnalyticsProperty.ItemsCompletedCount,
  PageName: OnboardingAnalyticsProperty.PageName,
  ButtonName: OnboardingAnalyticsProperty.ButtonName,
  SyncChoiceSelected: OnboardingAnalyticsProperty.SyncChoiceSelected,
  OwnAnalyzedSessionsVolume:
    OnboardingAnalyticsProperty.OwnAnalyzedSessionsVolume,
  OrgAnalyzedSessionsVolume:
    OnboardingAnalyticsProperty.OrgAnalyzedSessionsVolume,
} as const satisfies Record<
  keyof typeof OnboardingAnalyticsProperty,
  OnboardingAnalyticsProperty
>;

const ONBOARDING_PROPERTY_CARRIES_ARRAY: Record<
  OnboardingAnalyticsProperty,
  boolean
> = {
  [OnboardingAnalyticsProperty.Surface]: false,
  [OnboardingAnalyticsProperty.FlowId]: false,
  [OnboardingAnalyticsProperty.FirstOrgUser]: false,
  [OnboardingAnalyticsProperty.StepIndex]: false,
  [OnboardingAnalyticsProperty.Step]: false,
  [OnboardingAnalyticsProperty.FromStep]: false,
  [OnboardingAnalyticsProperty.EntryPoint]: false,
  [OnboardingAnalyticsProperty.SkipAvailable]: false,
  [OnboardingAnalyticsProperty.DeviceId]: false,
  [OnboardingAnalyticsProperty.DurationSeconds]: false,
  [OnboardingAnalyticsProperty.StepsSkipped]: true,
  [OnboardingAnalyticsProperty.CtaId]: false,
  [OnboardingAnalyticsProperty.SessionsFoundCount]: false,
  [OnboardingAnalyticsProperty.HarnessesDetectedCount]: false,
  [OnboardingAnalyticsProperty.HarnessesDetected]: true,
  [OnboardingAnalyticsProperty.AccountProvider]: false,
  [OnboardingAnalyticsProperty.AccountMode]: true,
  [OnboardingAnalyticsProperty.FailureReason]: false,
  [OnboardingAnalyticsProperty.OrgMembership]: false,
  [OnboardingAnalyticsProperty.SyncPolicyChoice]: false,
  [OnboardingAnalyticsProperty.InvitesSentCount]: false,
  [OnboardingAnalyticsProperty.DownloadClicked]: false,
  [OnboardingAnalyticsProperty.GitHubConnected]: false,
  [OnboardingAnalyticsProperty.TourSource]: false,
  [OnboardingAnalyticsProperty.TourStepId]: false,
  [OnboardingAnalyticsProperty.TourStepIndex]: false,
  [OnboardingAnalyticsProperty.TourStepsViewedCount]: false,
  [OnboardingAnalyticsProperty.AtTourStepIndex]: false,
  [OnboardingAnalyticsProperty.AtTourStepId]: false,
  [OnboardingAnalyticsProperty.ItemId]: false,
  [OnboardingAnalyticsProperty.ItemsCompletedCount]: false,
  [OnboardingAnalyticsProperty.PageName]: false,
  [OnboardingAnalyticsProperty.ButtonName]: false,
  [OnboardingAnalyticsProperty.SyncChoiceSelected]: false,
  [OnboardingAnalyticsProperty.OwnAnalyzedSessionsVolume]: false,
  [OnboardingAnalyticsProperty.OrgAnalyzedSessionsVolume]: false,
};

export const DESKTOP_ANALYTICS_ARRAY_PROPERTY_KEYS: ReadonlySet<string> =
  new Set(
    Object.entries(ONBOARDING_PROPERTY_CARRIES_ARRAY)
      .filter(([, carriesArray]) => carriesArray)
      .map(([key]) => key)
  );

export const DESKTOP_ANALYTICS_ARRAY_MAX_ITEMS = 24;

export const DESKTOP_ANALYTICS_ARRAY_ELEMENT_MAX_LENGTH = 64;

export const DesktopAnalyticsPropertyKey = {
  CheckId: "check_id",
  CommandId: "command_id",
  Component: "component",
  DesktopClientVersion: "desktop_client_version",
  DurationMs: "duration_ms",
  Environment: "environment",
  Error: "error",
  ErrorClass: "error_class",
  ErrorCode: "error_code",
  FoundElsewhere: "found_elsewhere",
  LatencyMs: "latency_ms",
  OperationClass: "operation_class",
  OperationType: "operation_type",
  Outcome: "outcome",
  PayloadBytes: "payload_bytes",
  Platform: "platform",
  PluginCount: "plugin_count",
  PeakRequestConcurrency: "peak_request_concurrency",
  Reason: "reason",
  RequestCount: "request_count",
  RowCount: "row_count",
  HydratedRowCount: "hydrated_row_count",
  ReplayCommandCount: "replay_command_count",
  SessionCount: "session_count",
  Shell: "shell",
  SyncMode: "sync_mode",
  TimeToResolveMs: "time_to_resolve_ms",
  Version: "version",
  ...ONBOARDING_WIRE_PROPERTY_KEYS,
} as const;
export type DesktopAnalyticsPropertyKey =
  (typeof DesktopAnalyticsPropertyKey)[keyof typeof DesktopAnalyticsPropertyKey];
