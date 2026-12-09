export const TelemetryAttribute = {
  ServiceName: "service.name",
  ServiceVersion: "service.version",
  AppInstallationId: "app.installation.id",
  AppClientVersion: "app.client.version",
  DeviceId: "device.id",
  AppOrganizationId: "app.organization.id",
  UserId: "user.id",
  DeploymentEnvironmentName: "deployment.environment.name",
  ExceptionType: "exception.type",
  ExceptionMessage: "exception.message",
  ExceptionStacktrace: "exception.stacktrace",
  AppExceptionOrigin: "app.exception.origin",
  AppBootFailureKind: "app.boot_failure.kind",
  AppBootFailureOutcome: "app.boot_failure.outcome",
  AppOperatingMode: "app.operating_mode",
  AppLifecycleEvent: "app.lifecycle.event",
  AppAgentMonitorRuntimeStatus: "app.agent_monitor.runtime_status",
  AppTelemetryExportDroppedOversizeCount:
    "app.telemetry_export.dropped_oversize_count",
  AppTelemetryExportDroppedNoSessionCount:
    "app.telemetry_export.dropped_no_session_count",
  AppTelemetryExportDroppedRateLimitedCount:
    "app.telemetry_export.dropped_rate_limited_count",
  AppTelemetryExportDroppedCollectorUnavailableCount:
    "app.telemetry_export.dropped_collector_unavailable_count",
  AppTelemetryExportDroppedInvalidCount:
    "app.telemetry_export.dropped_invalid_count",
  AppTelemetryExportSentCount: "app.telemetry_export.sent_count",
  HttpRequestMethod: "http.request.method",
  HttpResponseStatusCode: "http.response.status_code",
  UrlPath: "url.path",
  DurationMs: "duration_ms",
  CodeFunctionName: "code.function.name",
  CodeFilePath: "code.file.path",
  CodeLineNumber: "code.line.number",
  CodeColumnNumber: "code.column.number",
  ErrorType: "error.type",
  AppErrorSource: "app.error.source",
  ArtifactType: "artifact.type",
  ArtifactStatus: "artifact.status",
  GenAiUsageInputTokens: "gen_ai.usage.input_tokens",
  GenAiUsageOutputTokens: "gen_ai.usage.output_tokens",
  GenAiRequestModel: "gen_ai.request.model",
  GenAiResponseId: "gen_ai.response.id",
  GenAiUsageCacheCreationInputTokens:
    "gen_ai.usage.cache_creation.input_tokens",
  GenAiUsageCacheReadInputTokens: "gen_ai.usage.cache_read.input_tokens",
  GenAiOperationName: "gen_ai.operation.name",
  SyncEvent: "sync.event",
  SyncOutcome: "sync.outcome",
  SyncPayloadBytes: "sync.payload_bytes",
  SyncLatencyMs: "sync.latency_ms",
  SyncReason: "sync.reason",
  SyncLane: "sync.lane",
  SyncDeadLetteredCount: "sync.dead_lettered_count",
  SyncBatchId: "sync.batch_id",
  SyncSessionCount: "sync.session_count",
  SyncAttempt: "sync.attempt",
  SyncPayloadShaping: "sync.payload_shaping",
  SyncTilingStrippedCount: "sync.tiling_stripped_count",
  SyncFreshestSessionLagMs: "sync.freshest_session_lag_ms",
  GenAiCostUsage: "gen_ai.cost.usage",
  GenAiPermissionDecision: "gen_ai.permission.decision",
  GenAiPermissionSource: "gen_ai.permission.source",
  HarnessName: "harness.name",
  IpcOperation: "ipc.operation",
  IpcMatchedCount: "ipc.matched_count",
  IpcPayloadBytes: "ipc.payload_bytes",
  IpcQueryExecution: "ipc.query_execution",
  IpcQueryRefusal: "ipc.query_refusal",
  IpcQuerySource: "ipc.query_source",
  IpcResultCount: "ipc.result_count",
  IpcScannedCount: "ipc.scanned_count",
  IpcSessionCount: "ipc.session_count",
  ImportEvent: "import.event",
  ImportOutcome: "import.outcome",
  ImportGroupLabel: "import.group_label",
  ImportGroupFailedCount: "import.group_failed_count",
  ImportSessionsIncomplete: "import.sessions_incomplete",
  ImportSessionsPendingRevision: "import.sessions_pending_revision",
  ImportSourcesRemaining: "import.sources_remaining",
  ImportIngestFailure: "import.ingest_failure",
  ImportIngestFailedCount: "import.ingest_failed_count",
  ImportParseDegradedSite: "import.parse_degraded_site",
  ImportSourcesQuarantinedParse: "import.sources_quarantined_parse",
  ImportSourcesQuarantinedImport: "import.sources_quarantined_import",
  AuthOutcome: "auth.outcome",
  AuthReason: "auth.reason",
  OnboardingStep: "onboarding.step",
  OnboardingEvent: "onboarding.event",
  OnboardingConsentLevel: "onboarding.consent_level",
  OnboardingAnalyticsAction: "onboarding_analytics.action",
  OnboardingAnalyticsReason: "onboarding_analytics.reason",
  OnboardingAnalyticsOriginalEvent: "onboarding_analytics.original_event",
  OnboardingAnalyticsStep: "onboarding_analytics.step",
  OnboardingAnalyticsFlowId: "onboarding_analytics.flow_id",
  UpdateEvent: "update.event",
  UpdateFromVersion: "update.from_version",
  UpdateToVersion: "update.to_version",
  UpdateFailureReason: "update.failure_reason",
  UpdateBootAttempts: "update.boot_attempts",
  UpdateCurrentVersionAgeDays: "update.current_version_age_days",
  DeadEndTreatment: "dead_end.treatment",
  DeadEndPhase: "dead_end.phase",
  DeadEndState: "dead_end.state",
  DeadEndReason: "dead_end.reason",
  DeadEndRetryOffered: "dead_end.retry_offered",
  DeadEndRetryAttempt: "dead_end.retry_attempt",
  DeadEndRetryOutcome: "dead_end.retry_outcome",
  RoutineId: "routine.id",
  RoutineEvent: "routine.event",
  RoutineTrigger: "routine.trigger",
  RoutineOutcome: "routine.outcome",
  RoutineFailureReason: "routine.failure_reason",
  RoutineStepIndex: "routine.step_index",
  AuditEvent: "audit.event",
  AuditActorKind: "audit.actor_kind",
  AuditDecision: "audit.decision",
} as const;

export type TelemetryAttributeName =
  (typeof TelemetryAttribute)[keyof typeof TelemetryAttribute];

export const CollectorAllowedAttributeKeys: readonly TelemetryAttributeName[] =
  [...new Set(Object.values(TelemetryAttribute))].sort();

export const CollectorProductSignalAttributeKeys: readonly TelemetryAttributeName[] =
  [
    ...new Set<TelemetryAttributeName>([TelemetryAttribute.GenAiRequestModel]),
  ].sort();

export const TelemetryAttributeOwnership = {
  Otel: "otel",
  ClosedLoopCompatibility: "closedloop_compatibility",
} as const;

export type TelemetryAttributeOwnership =
  (typeof TelemetryAttributeOwnership)[keyof typeof TelemetryAttributeOwnership];

export const ResourceTelemetryAttributes = [
  TelemetryAttribute.ServiceName,
  TelemetryAttribute.ServiceVersion,
  TelemetryAttribute.DeviceId,
  TelemetryAttribute.HarnessName,
] as const;

export const RoutineAuditTelemetryAttributes = [
  TelemetryAttribute.RoutineId,
  TelemetryAttribute.RoutineEvent,
  TelemetryAttribute.RoutineTrigger,
  TelemetryAttribute.RoutineOutcome,
  TelemetryAttribute.RoutineFailureReason,
  TelemetryAttribute.RoutineStepIndex,
  TelemetryAttribute.DurationMs,
  TelemetryAttribute.AuditEvent,
  TelemetryAttribute.AuditActorKind,
  TelemetryAttribute.AuditDecision,
] as const;

export const AppTelemetryAttributes = [
  TelemetryAttribute.AppInstallationId,
  TelemetryAttribute.AppOrganizationId,
  TelemetryAttribute.DeploymentEnvironmentName,
  TelemetryAttribute.ExceptionType,
  TelemetryAttribute.ExceptionMessage,
  TelemetryAttribute.ExceptionStacktrace,
  TelemetryAttribute.AppExceptionOrigin,
  TelemetryAttribute.AppBootFailureKind,
  TelemetryAttribute.AppBootFailureOutcome,
  TelemetryAttribute.AppOperatingMode,
  TelemetryAttribute.AppLifecycleEvent,
  TelemetryAttribute.AppAgentMonitorRuntimeStatus,
  TelemetryAttribute.AppTelemetryExportDroppedOversizeCount,
  TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount,
  TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount,
  TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount,
  TelemetryAttribute.AppTelemetryExportDroppedInvalidCount,
  TelemetryAttribute.AppTelemetryExportSentCount,
  TelemetryAttribute.ImportEvent,
  TelemetryAttribute.ImportOutcome,
  TelemetryAttribute.ImportGroupLabel,
  TelemetryAttribute.ImportGroupFailedCount,
  TelemetryAttribute.ImportSessionsIncomplete,
  TelemetryAttribute.ImportSessionsPendingRevision,
  TelemetryAttribute.HarnessName,
  TelemetryAttribute.ImportSourcesRemaining,
  TelemetryAttribute.ImportIngestFailure,
  TelemetryAttribute.ImportIngestFailedCount,
  TelemetryAttribute.ImportParseDegradedSite,
  TelemetryAttribute.ImportSourcesQuarantinedParse,
  TelemetryAttribute.ImportSourcesQuarantinedImport,
  TelemetryAttribute.AuthOutcome,
  TelemetryAttribute.AuthReason,
  TelemetryAttribute.OnboardingStep,
  TelemetryAttribute.OnboardingEvent,
  TelemetryAttribute.OnboardingConsentLevel,
  TelemetryAttribute.OnboardingAnalyticsAction,
  TelemetryAttribute.OnboardingAnalyticsReason,
  TelemetryAttribute.OnboardingAnalyticsOriginalEvent,
  TelemetryAttribute.OnboardingAnalyticsStep,
  TelemetryAttribute.OnboardingAnalyticsFlowId,
  TelemetryAttribute.UpdateEvent,
  TelemetryAttribute.UpdateFromVersion,
  TelemetryAttribute.UpdateToVersion,
  TelemetryAttribute.UpdateFailureReason,
  TelemetryAttribute.UpdateBootAttempts,
  TelemetryAttribute.UpdateCurrentVersionAgeDays,
  TelemetryAttribute.DeadEndTreatment,
  TelemetryAttribute.DeadEndPhase,
  TelemetryAttribute.DeadEndState,
  TelemetryAttribute.DeadEndReason,
  TelemetryAttribute.DeadEndRetryOffered,
  TelemetryAttribute.DeadEndRetryAttempt,
  TelemetryAttribute.DeadEndRetryOutcome,
  TelemetryAttribute.HttpResponseStatusCode,
  ...RoutineAuditTelemetryAttributes,
] as const;

export const HttpSpanTelemetryAttributes = [
  TelemetryAttribute.HttpRequestMethod,
  TelemetryAttribute.HttpResponseStatusCode,
  TelemetryAttribute.UrlPath,
] as const;

export const CompatibilitySpanTelemetryAttributes = [
  TelemetryAttribute.DurationMs,
] as const;

export const CodeSpanTelemetryAttributes = [
  TelemetryAttribute.CodeFunctionName,
  TelemetryAttribute.CodeFilePath,
  TelemetryAttribute.CodeLineNumber,
  TelemetryAttribute.CodeColumnNumber,
] as const;

export const ErrorSpanTelemetryAttributes = [
  TelemetryAttribute.ErrorType,
] as const;

export const ApiSpanTelemetryAttributes = [
  TelemetryAttribute.AppOrganizationId,
  TelemetryAttribute.AppInstallationId,
  TelemetryAttribute.AppClientVersion,
  TelemetryAttribute.UserId,
  TelemetryAttribute.AppErrorSource,
  TelemetryAttribute.ArtifactType,
  TelemetryAttribute.ArtifactStatus,
  TelemetryAttribute.SyncBatchId,
] as const;

export const GenAiTelemetryAttributes = [
  TelemetryAttribute.GenAiUsageInputTokens,
  TelemetryAttribute.GenAiUsageOutputTokens,
  TelemetryAttribute.GenAiRequestModel,
  TelemetryAttribute.GenAiResponseId,
  TelemetryAttribute.GenAiUsageCacheCreationInputTokens,
  TelemetryAttribute.GenAiUsageCacheReadInputTokens,
  TelemetryAttribute.GenAiCostUsage,
  TelemetryAttribute.GenAiOperationName,
] as const;

export const PermissionTelemetryAttributes = [
  TelemetryAttribute.GenAiPermissionDecision,
  TelemetryAttribute.GenAiPermissionSource,
] as const;

export const SyncTelemetryAttributes = [
  TelemetryAttribute.SyncEvent,
  TelemetryAttribute.SyncOutcome,
  TelemetryAttribute.SyncPayloadBytes,
  TelemetryAttribute.SyncLatencyMs,
  TelemetryAttribute.SyncReason,
  TelemetryAttribute.SyncLane,
  TelemetryAttribute.SyncDeadLetteredCount,
  TelemetryAttribute.SyncBatchId,
  TelemetryAttribute.SyncSessionCount,
  TelemetryAttribute.SyncAttempt,
  TelemetryAttribute.SyncPayloadShaping,
  TelemetryAttribute.SyncTilingStrippedCount,
  TelemetryAttribute.SyncFreshestSessionLagMs,
  TelemetryAttribute.AppOrganizationId,
  TelemetryAttribute.AppOperatingMode,
] as const;

export const IpcTelemetryAttributes = [
  TelemetryAttribute.IpcOperation,
  TelemetryAttribute.DurationMs,
  TelemetryAttribute.IpcMatchedCount,
  TelemetryAttribute.IpcPayloadBytes,
  TelemetryAttribute.IpcQueryExecution,
  TelemetryAttribute.IpcQueryRefusal,
  TelemetryAttribute.IpcQuerySource,
  TelemetryAttribute.IpcResultCount,
  TelemetryAttribute.IpcScannedCount,
  TelemetryAttribute.IpcSessionCount,
  TelemetryAttribute.ErrorType,
] as const;

export const OtelTelemetryAttributes = [
  TelemetryAttribute.ServiceName,
  TelemetryAttribute.ServiceVersion,
  TelemetryAttribute.AppInstallationId,
  TelemetryAttribute.DeviceId,
  TelemetryAttribute.UserId,
  TelemetryAttribute.DeploymentEnvironmentName,
  TelemetryAttribute.ExceptionType,
  TelemetryAttribute.ExceptionMessage,
  TelemetryAttribute.ExceptionStacktrace,
  TelemetryAttribute.HttpRequestMethod,
  TelemetryAttribute.HttpResponseStatusCode,
  TelemetryAttribute.UrlPath,
  TelemetryAttribute.CodeFunctionName,
  TelemetryAttribute.CodeFilePath,
  TelemetryAttribute.CodeLineNumber,
  TelemetryAttribute.CodeColumnNumber,
  TelemetryAttribute.ErrorType,
  TelemetryAttribute.GenAiUsageInputTokens,
  TelemetryAttribute.GenAiUsageOutputTokens,
  TelemetryAttribute.GenAiRequestModel,
  TelemetryAttribute.GenAiResponseId,
  TelemetryAttribute.GenAiOperationName,
] as const;

export const ClosedLoopCompatibilityAttribute = {
  AppOrganizationId: TelemetryAttribute.AppOrganizationId,
  AppClientVersion: TelemetryAttribute.AppClientVersion,
  AppErrorSource: TelemetryAttribute.AppErrorSource,
  ArtifactType: TelemetryAttribute.ArtifactType,
  ArtifactStatus: TelemetryAttribute.ArtifactStatus,
  AppExceptionOrigin: TelemetryAttribute.AppExceptionOrigin,
  AppBootFailureKind: TelemetryAttribute.AppBootFailureKind,
  AppBootFailureOutcome: TelemetryAttribute.AppBootFailureOutcome,
  AppOperatingMode: TelemetryAttribute.AppOperatingMode,
  AppLifecycleEvent: TelemetryAttribute.AppLifecycleEvent,
  AppAgentMonitorRuntimeStatus: TelemetryAttribute.AppAgentMonitorRuntimeStatus,
  AppTelemetryExportDroppedOversizeCount:
    TelemetryAttribute.AppTelemetryExportDroppedOversizeCount,
  AppTelemetryExportDroppedNoSessionCount:
    TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount,
  AppTelemetryExportDroppedRateLimitedCount:
    TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount,
  AppTelemetryExportDroppedCollectorUnavailableCount:
    TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount,
  AppTelemetryExportDroppedInvalidCount:
    TelemetryAttribute.AppTelemetryExportDroppedInvalidCount,
  AppTelemetryExportSentCount: TelemetryAttribute.AppTelemetryExportSentCount,
  DurationMs: TelemetryAttribute.DurationMs,
  GenAiUsageCacheCreationInputTokens:
    TelemetryAttribute.GenAiUsageCacheCreationInputTokens,
  GenAiUsageCacheReadInputTokens:
    TelemetryAttribute.GenAiUsageCacheReadInputTokens,
  SyncEvent: TelemetryAttribute.SyncEvent,
  SyncOutcome: TelemetryAttribute.SyncOutcome,
  SyncPayloadBytes: TelemetryAttribute.SyncPayloadBytes,
  SyncLatencyMs: TelemetryAttribute.SyncLatencyMs,
  SyncReason: TelemetryAttribute.SyncReason,
  SyncLane: TelemetryAttribute.SyncLane,
  SyncDeadLetteredCount: TelemetryAttribute.SyncDeadLetteredCount,
  SyncBatchId: TelemetryAttribute.SyncBatchId,
  SyncSessionCount: TelemetryAttribute.SyncSessionCount,
  SyncAttempt: TelemetryAttribute.SyncAttempt,
  SyncPayloadShaping: TelemetryAttribute.SyncPayloadShaping,
  SyncTilingStrippedCount: TelemetryAttribute.SyncTilingStrippedCount,
  SyncFreshestSessionLagMs: TelemetryAttribute.SyncFreshestSessionLagMs,
  GenAiCostUsage: TelemetryAttribute.GenAiCostUsage,
  GenAiPermissionDecision: TelemetryAttribute.GenAiPermissionDecision,
  GenAiPermissionSource: TelemetryAttribute.GenAiPermissionSource,
  HarnessName: TelemetryAttribute.HarnessName,
  IpcOperation: TelemetryAttribute.IpcOperation,
  IpcMatchedCount: TelemetryAttribute.IpcMatchedCount,
  IpcPayloadBytes: TelemetryAttribute.IpcPayloadBytes,
  IpcQueryExecution: TelemetryAttribute.IpcQueryExecution,
  IpcQueryRefusal: TelemetryAttribute.IpcQueryRefusal,
  IpcQuerySource: TelemetryAttribute.IpcQuerySource,
  IpcResultCount: TelemetryAttribute.IpcResultCount,
  IpcScannedCount: TelemetryAttribute.IpcScannedCount,
  IpcSessionCount: TelemetryAttribute.IpcSessionCount,
  ImportEvent: TelemetryAttribute.ImportEvent,
  ImportOutcome: TelemetryAttribute.ImportOutcome,
  ImportGroupLabel: TelemetryAttribute.ImportGroupLabel,
  ImportGroupFailedCount: TelemetryAttribute.ImportGroupFailedCount,
  ImportSessionsIncomplete: TelemetryAttribute.ImportSessionsIncomplete,
  ImportSessionsPendingRevision:
    TelemetryAttribute.ImportSessionsPendingRevision,
  ImportSourcesRemaining: TelemetryAttribute.ImportSourcesRemaining,
  ImportIngestFailure: TelemetryAttribute.ImportIngestFailure,
  ImportIngestFailedCount: TelemetryAttribute.ImportIngestFailedCount,
  ImportParseDegradedSite: TelemetryAttribute.ImportParseDegradedSite,
  ImportSourcesQuarantinedParse:
    TelemetryAttribute.ImportSourcesQuarantinedParse,
  ImportSourcesQuarantinedImport:
    TelemetryAttribute.ImportSourcesQuarantinedImport,
  AuthOutcome: TelemetryAttribute.AuthOutcome,
  AuthReason: TelemetryAttribute.AuthReason,
  OnboardingStep: TelemetryAttribute.OnboardingStep,
  OnboardingEvent: TelemetryAttribute.OnboardingEvent,
  OnboardingConsentLevel: TelemetryAttribute.OnboardingConsentLevel,
  OnboardingAnalyticsAction: TelemetryAttribute.OnboardingAnalyticsAction,
  OnboardingAnalyticsReason: TelemetryAttribute.OnboardingAnalyticsReason,
  OnboardingAnalyticsOriginalEvent:
    TelemetryAttribute.OnboardingAnalyticsOriginalEvent,
  OnboardingAnalyticsStep: TelemetryAttribute.OnboardingAnalyticsStep,
  OnboardingAnalyticsFlowId: TelemetryAttribute.OnboardingAnalyticsFlowId,
  UpdateEvent: TelemetryAttribute.UpdateEvent,
  UpdateFromVersion: TelemetryAttribute.UpdateFromVersion,
  UpdateToVersion: TelemetryAttribute.UpdateToVersion,
  UpdateFailureReason: TelemetryAttribute.UpdateFailureReason,
  UpdateBootAttempts: TelemetryAttribute.UpdateBootAttempts,
  UpdateCurrentVersionAgeDays: TelemetryAttribute.UpdateCurrentVersionAgeDays,
  DeadEndTreatment: TelemetryAttribute.DeadEndTreatment,
  DeadEndPhase: TelemetryAttribute.DeadEndPhase,
  DeadEndState: TelemetryAttribute.DeadEndState,
  DeadEndReason: TelemetryAttribute.DeadEndReason,
  DeadEndRetryOffered: TelemetryAttribute.DeadEndRetryOffered,
  DeadEndRetryAttempt: TelemetryAttribute.DeadEndRetryAttempt,
  DeadEndRetryOutcome: TelemetryAttribute.DeadEndRetryOutcome,
  RoutineId: TelemetryAttribute.RoutineId,
  RoutineEvent: TelemetryAttribute.RoutineEvent,
  RoutineTrigger: TelemetryAttribute.RoutineTrigger,
  RoutineOutcome: TelemetryAttribute.RoutineOutcome,
  RoutineFailureReason: TelemetryAttribute.RoutineFailureReason,
  RoutineStepIndex: TelemetryAttribute.RoutineStepIndex,
  AuditEvent: TelemetryAttribute.AuditEvent,
  AuditActorKind: TelemetryAttribute.AuditActorKind,
  AuditDecision: TelemetryAttribute.AuditDecision,
} as const;

export type ClosedLoopCompatibilityAttribute =
  (typeof ClosedLoopCompatibilityAttribute)[keyof typeof ClosedLoopCompatibilityAttribute];

export const TelemetryAttributeOwnershipByName = {
  [TelemetryAttribute.ServiceName]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.ServiceVersion]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.AppInstallationId]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.AppClientVersion]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeviceId]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.AppOrganizationId]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UserId]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.DeploymentEnvironmentName]:
    TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.ExceptionType]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.ExceptionMessage]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.ExceptionStacktrace]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.AppExceptionOrigin]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppBootFailureKind]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppBootFailureOutcome]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppOperatingMode]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppLifecycleEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppAgentMonitorRuntimeStatus]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppTelemetryExportDroppedOversizeCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppTelemetryExportDroppedInvalidCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AppTelemetryExportSentCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.HttpRequestMethod]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.HttpResponseStatusCode]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.UrlPath]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.DurationMs]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.CodeFunctionName]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.CodeFilePath]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.CodeLineNumber]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.CodeColumnNumber]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.ErrorType]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.AppErrorSource]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ArtifactType]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ArtifactStatus]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.GenAiUsageInputTokens]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.GenAiUsageOutputTokens]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.GenAiRequestModel]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.GenAiResponseId]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.GenAiOperationName]: TelemetryAttributeOwnership.Otel,
  [TelemetryAttribute.GenAiUsageCacheCreationInputTokens]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.GenAiUsageCacheReadInputTokens]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncOutcome]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncPayloadBytes]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncLatencyMs]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncReason]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncLane]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncDeadLetteredCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncBatchId]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncSessionCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncAttempt]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncPayloadShaping]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncTilingStrippedCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.SyncFreshestSessionLagMs]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.GenAiCostUsage]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.GenAiPermissionDecision]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.GenAiPermissionSource]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.HarnessName]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcOperation]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcMatchedCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcPayloadBytes]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcQueryExecution]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcQueryRefusal]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcQuerySource]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcResultCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcScannedCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.IpcSessionCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportOutcome]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportGroupLabel]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportGroupFailedCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportSessionsIncomplete]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportSessionsPendingRevision]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportSourcesRemaining]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportIngestFailure]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportIngestFailedCount]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportParseDegradedSite]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportSourcesQuarantinedParse]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.ImportSourcesQuarantinedImport]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AuthOutcome]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AuthReason]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingStep]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingConsentLevel]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingAnalyticsAction]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingAnalyticsReason]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingAnalyticsOriginalEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingAnalyticsStep]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.OnboardingAnalyticsFlowId]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UpdateEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UpdateFromVersion]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UpdateToVersion]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UpdateFailureReason]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UpdateBootAttempts]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.UpdateCurrentVersionAgeDays]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndTreatment]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndPhase]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndState]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndReason]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndRetryOffered]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndRetryAttempt]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.DeadEndRetryOutcome]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.RoutineId]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.RoutineEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.RoutineTrigger]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.RoutineOutcome]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.RoutineFailureReason]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.RoutineStepIndex]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AuditEvent]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AuditActorKind]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
  [TelemetryAttribute.AuditDecision]:
    TelemetryAttributeOwnership.ClosedLoopCompatibility,
} as const satisfies Record<
  TelemetryAttributeName,
  TelemetryAttributeOwnership
>;

export const DeprecatedCodeTelemetryAttributes = {
  CodeFunction: "code.function",
  CodeFilepath: "code.filepath",
  CodeLineno: "code.lineno",
  CodeColumn: "code.column",
  CodeNamespace: "code.namespace",
} as const;

export type DeprecatedCodeTelemetryAttribute =
  (typeof DeprecatedCodeTelemetryAttributes)[keyof typeof DeprecatedCodeTelemetryAttributes];

export const TelemetryServiceName = {
  Desktop: "cl-desktop",
} as const;

export type TelemetryServiceName =
  (typeof TelemetryServiceName)[keyof typeof TelemetryServiceName];
