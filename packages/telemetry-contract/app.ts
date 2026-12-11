import { z } from "zod";
import {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "./app-boot-failure-kind";
import { AppExceptionOrigin } from "./app-exception-origin";
import { TelemetryAttribute } from "./src/attributes";
import { TelemetryHarnessName } from "./src/resource";
import {
  boundedText,
  TELEMETRY_UUID_PATTERN,
  TelemetryDurationMsMax,
  TelemetryTextMaxLength,
} from "./src/schema-primitives";

export const ImportGroupLabel = {
  Events: "events",
  TokenUsage: "token_usage",
  TokenEvents: "token_events",
  ActivitySegments: "activity_segments",
  LinkSnapshotBefore: "link_snapshot_before",
  ArtifactLinks: "artifact_links",
  PullRequests: "pull_requests",
  PrLinkTeardownWatermark: "pr_link_teardown_watermark",
  SegmentWorkItemRefs: "segment_work_item_refs",
  ComponentInvocations: "component_invocations",
  LinkSnapshotAfter: "link_snapshot_after",
  SyncWatermark: "sync_watermark",
  AnalyticsRollup: "analytics_rollup",
  RevisionSeal: "revision_seal",
  Unknown: "unknown",
} as const;

export type ImportGroupLabel =
  (typeof ImportGroupLabel)[keyof typeof ImportGroupLabel];

export const ImportHealthEvent = {
  GroupFailed: "group_failed",
  Pass: "pass",
  SourcesRemaining: "sources_remaining",
  HarnessNotAdvancing: "harness_not_advancing",
  IngestFailed: "ingest_failed",
  WatchLost: "watch_lost",
  MaterializeFailed: "materialize_failed",
  MaterializeTimedOut: "materialize_timed_out",
} as const;

export type ImportHealthEvent =
  (typeof ImportHealthEvent)[keyof typeof ImportHealthEvent];

export const AuthOutcome = {
  PairingRejected: "pairing_rejected",
  TokenRefreshFailed: "token_refresh_failed",
  TokenRejected: "token_rejected",
  SignInExchangeFailed: "sign_in_exchange_failed",
  SignUpExchangeFailed: "sign_up_exchange_failed",
  SignInRedirectFailed: "sign_in_redirect_failed",
  SignUpRedirectFailed: "sign_up_redirect_failed",
} as const;

export type AuthOutcome = (typeof AuthOutcome)[keyof typeof AuthOutcome];

export const AuthReason = {
  ComputeTargetRegisterFailed: "compute_target_register_failed",
  ComputeTargetUpdateFailed: "compute_target_update_failed",
  OnlineStateUpdateFailed: "online_state_update_failed",
  PendingCommandsLookupFailed: "pending_commands_lookup_failed",
  CloudInternalError: "cloud_internal_error",
  NoRejectionReason: "no_rejection_reason",
  RelayRejectedCredential: "relay_rejected_credential",
  CredentialUnreadable: "credential_unreadable",
  PopUnavailable: "pop_unavailable",
  PopRejected: "pop_rejected",
  AlreadyUsed: "already_used",
  OrgRequired: "org_required",
  CredentialInvalid: "credential_invalid",
  BadRequest: "bad_request",
  ServerUnavailable: "server_unavailable",
  NetworkUnreachable: "network_unreachable",
  IdentityReadFailed: "identity_read_failed",
  AccessTokenRejected: "access_token_rejected",
  SignInStartFailed: "sign_in_start_failed",
  BrowserOpenFailed: "browser_open_failed",
  RedirectTimeout: "redirect_timeout",
  CallbackInvalid: "callback_invalid",
  Unknown: "unknown",
} as const;

export type AuthReason = (typeof AuthReason)[keyof typeof AuthReason];

export const OnboardingStep = {
  Auth: "auth",
  Setup: "setup",
  Done: "done",
} as const;

export type OnboardingStep =
  (typeof OnboardingStep)[keyof typeof OnboardingStep];

export const OnboardingEvent = {
  StepReached: "step_reached",
  Failed: "failed",
  Abandoned: "abandoned",
  ConsentRecorded: "consent_recorded",
} as const;

export type OnboardingEvent =
  (typeof OnboardingEvent)[keyof typeof OnboardingEvent];

export const OnboardingConsentLevel = {
  Off: "off",
  Metadata: "metadata",
  Redacted: "redacted",
  Full: "full",
  Unknown: "unknown",
} as const;

export type OnboardingConsentLevel =
  (typeof OnboardingConsentLevel)[keyof typeof OnboardingConsentLevel];

export const OnboardingAnalyticsAction = {
  EventDropped: "event_dropped",
} as const;

export type OnboardingAnalyticsAction =
  (typeof OnboardingAnalyticsAction)[keyof typeof OnboardingAnalyticsAction];

export const OnboardingAnalyticsDropReason = {
  UserSignedOut: "user_signed_out",
  IdentityChanged: "identity_changed",
  OrganizationMismatch: "organization_mismatch",
  QueueExpired: "queue_expired",
  QueueOverflow: "queue_overflow",
} as const;

export type OnboardingAnalyticsDropReason =
  (typeof OnboardingAnalyticsDropReason)[keyof typeof OnboardingAnalyticsDropReason];

export const OnboardingAnalyticsOriginalEvent = {
  FlowStarted: "onboarding_flow_started",
  StepViewed: "onboarding_step_viewed",
  StepCompleted: "onboarding_step_completed",
  StepFailed: "onboarding_step_failed",
  StepSkipped: "onboarding_step_skipped",
  StepBack: "onboarding_step_back",
  CtaClicked: "onboarding_cta_clicked",
  FlowCompleted: "onboarding_flow_completed",
  TourStarted: "onboarding_tour_started",
  TourStepViewed: "onboarding_tour_step_viewed",
  TourCompleted: "onboarding_tour_completed",
  TourSkipped: "onboarding_tour_skipped",
  ChecklistItemCompleted: "onboarding_checklist_item_completed",
  ChecklistCompleted: "onboarding_checklist_completed",
  PageViewed: "page_viewed",
  ButtonClicked: "button_clicked",
} as const;

export type OnboardingAnalyticsOriginalEvent =
  (typeof OnboardingAnalyticsOriginalEvent)[keyof typeof OnboardingAnalyticsOriginalEvent];

export const OnboardingAnalyticsStep = {
  Welcome: "welcome",
  SessionDiscovery: "session_discovery",
  Account: "account",
  CreateOrganization: "create_organization",
  ChooseOrganization: "choose_organization",
  SyncPolicy: "sync_policy",
  InviteTeam: "invite_team",
  DownloadDesktop: "download_desktop",
  ConnectGitHub: "connect_github",
  DashboardAvailable: "dashboard_available",
  DashboardTour: "dashboard_tour",
  Ready: "ready",
} as const;

export type OnboardingAnalyticsStep =
  (typeof OnboardingAnalyticsStep)[keyof typeof OnboardingAnalyticsStep];

export const ImportOutcome = {
  Imported: "imported",
  Empty: "empty",
  Wedged: "wedged",
  Error: "error",
} as const;

export type ImportOutcome = (typeof ImportOutcome)[keyof typeof ImportOutcome];

export const ImportIngestFailure = {
  SourceParseThrew: "source_parse_threw",
  SourceParseTimedOut: "source_parse_timed_out",
  SessionParseDegraded: "session_parse_degraded",
  SessionParseUnreadable: "session_parse_unreadable",
  SessionRecordsUnrouted: "session_records_unrouted",
  SessionPayloadClamped: "session_payload_clamped",
} as const;

export type ImportIngestFailure =
  (typeof ImportIngestFailure)[keyof typeof ImportIngestFailure];

export const ImportParseDegradedSite = {
  MainTranscript: "main_transcript",
  FoldedChild: "folded_child",
  FoldedDescendant: "folded_descendant",
  Multiple: "multiple",
} as const;

export type ImportParseDegradedSite =
  (typeof ImportParseDegradedSite)[keyof typeof ImportParseDegradedSite];

export const UpdateEvent = {
  Check: "check",
  CheckFailed: "check_failed",
  Available: "available",
  DownloadStarted: "download_started",
  DownloadSucceeded: "download_succeeded",
  DownloadFailed: "download_failed",
  InstallBlocked: "install_blocked",
  InstallStarted: "install_started",
  RestartInitiated: "restart_initiated",
  RestartedOnNewVersion: "restarted_on_new_version",
  RestartFailed: "restart_failed",
} as const;

export type UpdateEvent = (typeof UpdateEvent)[keyof typeof UpdateEvent];

export const UpdateFailureReason = {
  DownloadError: "download_error",
  Signature: "signature",
  Permission: "permission",
  Disk: "disk",
  VersionUnchanged: "version_unchanged",
  CrashOnBoot: "crash_on_boot",
  UnexpectedVersion: "unexpected_version",
  Unknown: "unknown",
} as const;

export type UpdateFailureReason =
  (typeof UpdateFailureReason)[keyof typeof UpdateFailureReason];

export const DeadEndTreatment = {
  SessionsListStalled: "sessions_list_stalled",
  SessionsListUnavailable: "sessions_list_unavailable",
  SessionsListEmpty: "sessions_list_empty",
  SessionDetailStalled: "session_detail_stalled",
  SessionDetailNotFound: "session_detail_not_found",
  SessionDetailUnavailable: "session_detail_unavailable",
  BranchesListUnavailable: "branches_list_unavailable",
  BranchesListEmpty: "branches_list_empty",
  Unknown: "unknown",
} as const;

export type DeadEndTreatment =
  (typeof DeadEndTreatment)[keyof typeof DeadEndTreatment];

export const DeadEndPhase = {
  Rendered: "rendered",
  RetryAttempted: "retry_attempted",
  RetrySettled: "retry_settled",
} as const;

export type DeadEndPhase = (typeof DeadEndPhase)[keyof typeof DeadEndPhase];

export const DeadEndState = {
  Loading: "loading",
  Unavailable: "unavailable",
  NotApplicable: "not_applicable",
  Unknown: "unknown",
  TrueZero: "true_zero",
} as const;

export type DeadEndState = (typeof DeadEndState)[keyof typeof DeadEndState];

export const DeadEndReason = {
  NotYetSynced: "not_yet_synced",
  Absent: "absent",
  FetchFailed: "fetch_failed",
  PermissionDenied: "permission_denied",
  LoadingThresholdExceeded: "loading_threshold_exceeded",
  FilteredOut: "filtered_out",
  Unclassified: "unclassified",
} as const;

export type DeadEndReason = (typeof DeadEndReason)[keyof typeof DeadEndReason];

export const DeadEndRetryOutcome = {
  Recovered: "recovered",
  StillDeadEnd: "still_dead_end",
} as const;

export type DeadEndRetryOutcome =
  (typeof DeadEndRetryOutcome)[keyof typeof DeadEndRetryOutcome];

export const DEAD_END_RETRY_ATTEMPT_MAX = 32;

export const RoutineEvent = {
  Scheduled: "scheduled",
  Started: "started",
  StepSettled: "step_settled",
  Settled: "settled",
} as const;

export type RoutineEvent = (typeof RoutineEvent)[keyof typeof RoutineEvent];

export const RoutineTrigger = {
  Schedule: "schedule",
  Manual: "manual",
  Webhook: "webhook",
  Api: "api",
  Unknown: "unknown",
} as const;

export type RoutineTrigger =
  (typeof RoutineTrigger)[keyof typeof RoutineTrigger];

export const RoutineOutcome = {
  Success: "success",
  Failed: "failed",
  Skipped: "skipped",
  Timeout: "timeout",
  Canceled: "canceled",
  Unknown: "unknown",
} as const;

export type RoutineOutcome =
  (typeof RoutineOutcome)[keyof typeof RoutineOutcome];

export const RoutineFailureReason = {
  StepError: "step_error",
  PermissionDenied: "permission_denied",
  Timeout: "timeout",
  DependencyUnavailable: "dependency_unavailable",
  CanceledByUser: "canceled_by_user",
  Unknown: "unknown",
} as const;

export type RoutineFailureReason =
  (typeof RoutineFailureReason)[keyof typeof RoutineFailureReason];

export const ROUTINE_STEP_INDEX_MAX = 512;

export const AuditEvent = {
  EntryRecorded: "entry_recorded",
  EntryExported: "entry_exported",
  ExportFailed: "export_failed",
} as const;

export type AuditEvent = (typeof AuditEvent)[keyof typeof AuditEvent];

export const AuditActorKind = {
  User: "user",
  Agent: "agent",
  System: "system",
  Unknown: "unknown",
} as const;

export type AuditActorKind =
  (typeof AuditActorKind)[keyof typeof AuditActorKind];

export const AuditDecision = {
  Approved: "approved",
  Rejected: "rejected",
  AutoApproved: "auto_approved",
  Escalated: "escalated",
  Expired: "expired",
  Unknown: "unknown",
} as const;

export type AuditDecision = (typeof AuditDecision)[keyof typeof AuditDecision];

export const AgentMonitorRuntimeStatusKind = {
  Ready: "ready",
  Starting: "starting",
  Failed: "failed",
} as const;

export type AgentMonitorRuntimeStatusKind =
  (typeof AgentMonitorRuntimeStatusKind)[keyof typeof AgentMonitorRuntimeStatusKind];

export const AppTelemetrySchema = z
  .object({
    [TelemetryAttribute.AppInstallationId]: boundedText(
      TelemetryTextMaxLength.AppInstallationId
    ).optional(),
    [TelemetryAttribute.AppOrganizationId]: boundedText(
      TelemetryTextMaxLength.AppOrganizationId
    ).optional(),
    [TelemetryAttribute.DeploymentEnvironmentName]: boundedText(
      TelemetryTextMaxLength.DeploymentEnvironmentName
    ).optional(),
    [TelemetryAttribute.ExceptionType]: boundedText(
      TelemetryTextMaxLength.ExceptionType
    ).optional(),
    [TelemetryAttribute.ExceptionMessage]: boundedText(
      TelemetryTextMaxLength.ExceptionMessage
    ).optional(),
    [TelemetryAttribute.ExceptionStacktrace]: boundedText(
      TelemetryTextMaxLength.ExceptionStacktrace
    ).optional(),
    [TelemetryAttribute.AppExceptionOrigin]: z
      .enum([
        AppExceptionOrigin.PreInit,
        AppExceptionOrigin.Main,
        AppExceptionOrigin.Renderer,
      ])
      .optional(),
    [TelemetryAttribute.AppBootFailureKind]: z
      .enum(AppBootFailureKind)
      .optional(),
    [TelemetryAttribute.AppBootFailureOutcome]: z
      .enum(AppBootFailureOutcome)
      .optional(),
    [TelemetryAttribute.AppOperatingMode]: z
      .enum(["single_player", "multiplayer"])
      .optional(),
    [TelemetryAttribute.AppLifecycleEvent]: z
      .enum(["start", "heartbeat", "shutdown"])
      .optional(),
    [TelemetryAttribute.AppAgentMonitorRuntimeStatus]: z
      .enum(AgentMonitorRuntimeStatusKind)
      .optional(),
    [TelemetryAttribute.AppTelemetryExportDroppedOversizeCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.AppTelemetryExportDroppedInvalidCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.AppTelemetryExportSentCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.ImportEvent]: z.enum(ImportHealthEvent).optional(),
    [TelemetryAttribute.ImportOutcome]: z.enum(ImportOutcome).optional(),
    [TelemetryAttribute.ImportGroupLabel]: z.enum(ImportGroupLabel).optional(),
    [TelemetryAttribute.ImportGroupFailedCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.ImportSessionsIncomplete]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.ImportSessionsPendingRevision]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.HarnessName]: z.enum(TelemetryHarnessName).optional(),
    [TelemetryAttribute.ImportSourcesRemaining]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.ImportIngestFailure]: z
      .enum(ImportIngestFailure)
      .optional(),
    [TelemetryAttribute.ImportIngestFailedCount]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.ImportParseDegradedSite]: z
      .enum(ImportParseDegradedSite)
      .optional(),
    [TelemetryAttribute.ImportSourcesQuarantinedParse]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.ImportSourcesQuarantinedImport]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.AuthOutcome]: z.enum(AuthOutcome).optional(),
    [TelemetryAttribute.AuthReason]: z.enum(AuthReason).optional(),
    [TelemetryAttribute.OnboardingStep]: z.enum(OnboardingStep).optional(),
    [TelemetryAttribute.OnboardingEvent]: z.enum(OnboardingEvent).optional(),
    [TelemetryAttribute.OnboardingConsentLevel]: z
      .enum(OnboardingConsentLevel)
      .optional(),
    [TelemetryAttribute.OnboardingAnalyticsAction]: z
      .enum(OnboardingAnalyticsAction)
      .optional(),
    [TelemetryAttribute.OnboardingAnalyticsReason]: z
      .enum(OnboardingAnalyticsDropReason)
      .optional(),
    [TelemetryAttribute.OnboardingAnalyticsOriginalEvent]: z
      .enum(OnboardingAnalyticsOriginalEvent)
      .optional(),
    [TelemetryAttribute.OnboardingAnalyticsStep]: z
      .enum(OnboardingAnalyticsStep)
      .optional(),
    [TelemetryAttribute.OnboardingAnalyticsFlowId]: z
      .string()
      .regex(TELEMETRY_UUID_PATTERN)
      .optional(),
    [TelemetryAttribute.UpdateEvent]: z.enum(UpdateEvent).optional(),
    [TelemetryAttribute.UpdateFromVersion]: boundedText(
      TelemetryTextMaxLength.UpdateVersion
    ).optional(),
    [TelemetryAttribute.UpdateToVersion]: boundedText(
      TelemetryTextMaxLength.UpdateVersion
    ).optional(),
    [TelemetryAttribute.UpdateFailureReason]: z
      .enum(UpdateFailureReason)
      .optional(),
    [TelemetryAttribute.UpdateBootAttempts]: z.number().int().min(1).optional(),
    [TelemetryAttribute.UpdateCurrentVersionAgeDays]: z
      .number()
      .int()
      .min(0)
      .optional(),
    [TelemetryAttribute.DeadEndTreatment]: z.enum(DeadEndTreatment).optional(),
    [TelemetryAttribute.DeadEndPhase]: z.enum(DeadEndPhase).optional(),
    [TelemetryAttribute.DeadEndState]: z.enum(DeadEndState).optional(),
    [TelemetryAttribute.DeadEndReason]: z.enum(DeadEndReason).optional(),
    [TelemetryAttribute.DeadEndRetryOffered]: z.boolean().optional(),
    [TelemetryAttribute.DeadEndRetryAttempt]: z
      .number()
      .int()
      .min(0)
      .max(DEAD_END_RETRY_ATTEMPT_MAX)
      .optional(),
    [TelemetryAttribute.DeadEndRetryOutcome]: z
      .enum(DeadEndRetryOutcome)
      .optional(),
    [TelemetryAttribute.HttpResponseStatusCode]: z
      .number()
      .int()
      .min(100)
      .max(599)
      .optional(),
    [TelemetryAttribute.RoutineId]: z
      .string()
      .regex(TELEMETRY_UUID_PATTERN)
      .optional(),
    [TelemetryAttribute.RoutineEvent]: z.enum(RoutineEvent).optional(),
    [TelemetryAttribute.RoutineTrigger]: z.enum(RoutineTrigger).optional(),
    [TelemetryAttribute.RoutineOutcome]: z.enum(RoutineOutcome).optional(),
    [TelemetryAttribute.RoutineFailureReason]: z
      .enum(RoutineFailureReason)
      .optional(),
    [TelemetryAttribute.RoutineStepIndex]: z
      .number()
      .int()
      .min(0)
      .max(ROUTINE_STEP_INDEX_MAX)
      .optional(),
    [TelemetryAttribute.DurationMs]: z
      .number()
      .int()
      .min(0)
      .max(TelemetryDurationMsMax)
      .optional(),
    [TelemetryAttribute.AuditEvent]: z.enum(AuditEvent).optional(),
    [TelemetryAttribute.AuditActorKind]: z.enum(AuditActorKind).optional(),
    [TelemetryAttribute.AuditDecision]: z.enum(AuditDecision).optional(),
  })
  .strict();

export type AppTelemetry = z.infer<typeof AppTelemetrySchema>;
