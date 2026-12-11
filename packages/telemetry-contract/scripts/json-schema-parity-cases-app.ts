import {
  AgentMonitorRuntimeStatusKind,
  AuthOutcome,
  DEAD_END_RETRY_ATTEMPT_MAX,
  ImportHealthEvent,
  ImportIngestFailure,
  ROUTINE_STEP_INDEX_MAX,
} from "../app";
import {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "../app-boot-failure-kind";
import { TelemetryAttribute } from "../src/attributes";
import {
  TelemetryDurationMsMax,
  TelemetryTextMaxLength,
} from "../src/schema-primitives";
import { appPayload } from "../src/test-fixtures";
import {
  maxUnicodeText,
  overflowUnicodeText,
  type SchemaCheck,
} from "./json-schema-parity-fixtures";

export const appSchemaCheck: SchemaCheck = {
  path: "dist/schemas/app.schema.json",
  id: "https://closedloop.ai/schemas/telemetry-contract/app/v0.3.schema.json",
  enumParity: [
    {
      attribute: TelemetryAttribute.AuthOutcome,
      members: Object.values(AuthOutcome),
    },
    {
      attribute: TelemetryAttribute.ImportEvent,
      members: Object.values(ImportHealthEvent),
    },
  ],
  validPayloads: [
    {
      name: "empty app payload",
      payload: {},
    },
    {
      name: "all app fields",
      payload: {
        [TelemetryAttribute.AppInstallationId]: maxUnicodeText(
          TelemetryTextMaxLength.AppInstallationId
        ),
        [TelemetryAttribute.AppOrganizationId]: maxUnicodeText(
          TelemetryTextMaxLength.AppOrganizationId
        ),
        [TelemetryAttribute.DeploymentEnvironmentName]: maxUnicodeText(
          TelemetryTextMaxLength.DeploymentEnvironmentName
        ),
        [TelemetryAttribute.ExceptionType]: maxUnicodeText(
          TelemetryTextMaxLength.ExceptionType
        ),
        [TelemetryAttribute.ExceptionMessage]: maxUnicodeText(
          TelemetryTextMaxLength.ExceptionMessage
        ),
        [TelemetryAttribute.ExceptionStacktrace]: maxUnicodeText(
          TelemetryTextMaxLength.ExceptionStacktrace
        ),
        [TelemetryAttribute.AppExceptionOrigin]: "main",
        [TelemetryAttribute.AppOperatingMode]: "single_player",
        [TelemetryAttribute.AppLifecycleEvent]: "heartbeat",
      },
    },
    {
      name: "routine execution and audit fields (ISS-6313)",
      payload: {
        [TelemetryAttribute.RoutineId]: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
        [TelemetryAttribute.RoutineEvent]: "settled",
        [TelemetryAttribute.RoutineTrigger]: "schedule",
        [TelemetryAttribute.RoutineOutcome]: "skipped",
        [TelemetryAttribute.RoutineFailureReason]: "step_error",
        [TelemetryAttribute.RoutineStepIndex]: 4,
        [TelemetryAttribute.DurationMs]: 12_345,
        [TelemetryAttribute.AuditEvent]: "entry_recorded",
        [TelemetryAttribute.AuditActorKind]: "agent",
        [TelemetryAttribute.AuditDecision]: "auto_approved",
      },
    },
    {
      name: "onboarding analytics discard fields (ISS-12421)",
      payload: {
        [TelemetryAttribute.OnboardingAnalyticsAction]: "event_dropped",
        [TelemetryAttribute.OnboardingAnalyticsReason]: "queue_overflow",
        [TelemetryAttribute.OnboardingAnalyticsOriginalEvent]: "page_viewed",
        [TelemetryAttribute.OnboardingAnalyticsStep]: "connect_github",
        [TelemetryAttribute.OnboardingAnalyticsFlowId]:
          "90069504-7d38-4678-9e99-88637ed9333a",
        [TelemetryAttribute.DurationMs]: 2000,
      },
    },
    {
      name: "version-skew safe defaults on every non-discriminator enum (ISS-6313)",
      payload: {
        [TelemetryAttribute.RoutineTrigger]: "unknown",
        [TelemetryAttribute.RoutineOutcome]: "unknown",
        [TelemetryAttribute.RoutineFailureReason]: "unknown",
        [TelemetryAttribute.AuditActorKind]: "unknown",
        [TelemetryAttribute.AuditDecision]: "unknown",
      },
    },
    {
      name: "dead-end treatment fields (ISS-7249)",
      payload: {
        [TelemetryAttribute.DeadEndTreatment]: "session_detail_unavailable",
        [TelemetryAttribute.DeadEndPhase]: "retry_settled",
        [TelemetryAttribute.DeadEndState]: "unavailable",
        [TelemetryAttribute.DeadEndReason]: "fetch_failed",
        [TelemetryAttribute.DeadEndRetryOffered]: true,
        [TelemetryAttribute.DeadEndRetryAttempt]: 2,
        [TelemetryAttribute.DeadEndRetryOutcome]: "still_dead_end",
        [TelemetryAttribute.HttpResponseStatusCode]: 503,
      },
    },
    {
      name: "collector ingest-failure occurrence fields (ISS-6336)",
      payload: {
        [TelemetryAttribute.ImportEvent]: ImportHealthEvent.IngestFailed,
        [TelemetryAttribute.ImportIngestFailure]:
          ImportIngestFailure.SessionParseUnreadable,
        [TelemetryAttribute.ImportIngestFailedCount]: 2,
      },
    },
    {
      name: "quarantine gauge at zero (ISS-6336)",
      payload: {
        [TelemetryAttribute.ImportSourcesQuarantinedParse]: 0,
        [TelemetryAttribute.ImportSourcesQuarantinedImport]: 0,
      },
    },
    {
      name: "agent-monitor capture-liveness status (ISS-9082)",
      payload: {
        [TelemetryAttribute.AppLifecycleEvent]: "heartbeat",
        [TelemetryAttribute.AppAgentMonitorRuntimeStatus]:
          AgentMonitorRuntimeStatusKind.Failed,
      },
    },
    {
      name: "telemetry-export counts at zero (ISS-11866)",
      payload: {
        [TelemetryAttribute.AppLifecycleEvent]: "heartbeat",
        [TelemetryAttribute.AppTelemetryExportDroppedOversizeCount]: 0,
        [TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount]: 0,
        [TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount]: 0,
        [TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount]: 0,
        [TelemetryAttribute.AppTelemetryExportDroppedInvalidCount]: 0,
        [TelemetryAttribute.AppTelemetryExportSentCount]: 0,
      },
    },
    {
      name: "recovered store-open boot timeout (ISS-9259)",
      payload: {
        [TelemetryAttribute.AppBootFailureKind]:
          AppBootFailureKind.StoreOpenTimeout,
        [TelemetryAttribute.AppBootFailureOutcome]:
          AppBootFailureOutcome.Recovered,
      },
    },
  ],
  invalidPayloads: [
    {
      name: "unknown app attribute",
      payload: appPayload({ "app.unknown": "value" }),
    },
    {
      name: "unknown ingest-failure reason (ISS-6336)",
      payload: appPayload({
        [TelemetryAttribute.ImportIngestFailure]: "threw",
      }),
    },
    {
      name: "unknown boot-failure outcome (ISS-9259)",
      payload: appPayload({
        [TelemetryAttribute.AppBootFailureOutcome]: "retried",
      }),
    },
    {
      name: "unknown agent-monitor runtime status (ISS-9082)",
      payload: appPayload({
        [TelemetryAttribute.AppAgentMonitorRuntimeStatus]: "degraded",
      }),
    },
    {
      name: "fractional telemetry-export drop count (ISS-11866)",
      payload: appPayload({
        [TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount]: 1.5,
      }),
    },
    {
      name: "fractional telemetry-export sent count (ISS-11866)",
      payload: appPayload({
        [TelemetryAttribute.AppTelemetryExportSentCount]: 2.5,
      }),
    },
    {
      name: "negative telemetry-export drop count (ISS-11866)",
      payload: appPayload({
        [TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount]: -1,
      }),
    },
    {
      name: "negative ingest-failure count (ISS-6336)",
      payload: appPayload({
        [TelemetryAttribute.ImportIngestFailedCount]: -1,
      }),
    },
    {
      name: "fractional ingest-failure count (ISS-6336)",
      payload: appPayload({
        [TelemetryAttribute.ImportIngestFailedCount]: 1.5,
      }),
    },
    {
      name: "negative parse quarantine gauge (ISS-6336)",
      payload: appPayload({
        [TelemetryAttribute.ImportSourcesQuarantinedParse]: -1,
      }),
    },
    {
      name: "fractional import quarantine gauge (ISS-6336)",
      payload: appPayload({
        [TelemetryAttribute.ImportSourcesQuarantinedImport]: 2.5,
      }),
    },
    {
      name: "unknown routine trigger",
      payload: appPayload({
        [TelemetryAttribute.RoutineTrigger]: "cron",
      }),
    },
    {
      name: "non-terminal routine status used as an outcome",
      payload: appPayload({
        [TelemetryAttribute.RoutineOutcome]: "running",
      }),
    },
    {
      name: "unknown routine event",
      payload: appPayload({
        [TelemetryAttribute.RoutineEvent]: "queued",
      }),
    },
    {
      name: "unknown routine failure reason",
      payload: appPayload({
        [TelemetryAttribute.RoutineFailureReason]: "network",
      }),
    },
    {
      name: "unknown audit event",
      payload: appPayload({
        [TelemetryAttribute.AuditEvent]: "entry_deleted",
      }),
    },
    {
      name: "audit actor kind respelled away from the ledger token",
      payload: appPayload({
        [TelemetryAttribute.AuditActorKind]: "human",
      }),
    },
    {
      name: "unknown audit decision",
      payload: appPayload({
        [TelemetryAttribute.AuditDecision]: "pending",
      }),
    },
    {
      name: "routine id carrying a name alongside the uuid",
      payload: appPayload({
        [TelemetryAttribute.RoutineId]:
          "3f2504e0-4f89-41d3-9a0c-0305e82c3301 nightly upgrade",
      }),
    },
    {
      name: "onboarding analytics flow id that is not a uuid",
      payload: appPayload({
        [TelemetryAttribute.OnboardingAnalyticsFlowId]: "flow-1",
      }),
    },
    {
      name: "unknown onboarding analytics drop reason",
      payload: appPayload({
        [TelemetryAttribute.OnboardingAnalyticsReason]: "network_error",
      }),
    },
    {
      name: "routine id that is not a uuid",
      payload: appPayload({
        [TelemetryAttribute.RoutineId]: "rt_01H8XABCDEF",
      }),
    },
    {
      name: "negative routine step index",
      payload: appPayload({
        [TelemetryAttribute.RoutineStepIndex]: -1,
      }),
    },
    {
      name: "routine step index above the reported ceiling",
      payload: appPayload({
        [TelemetryAttribute.RoutineStepIndex]: ROUTINE_STEP_INDEX_MAX + 1,
      }),
    },
    {
      name: "fractional routine step index",
      payload: appPayload({
        [TelemetryAttribute.RoutineStepIndex]: 1.5,
      }),
    },
    {
      name: "negative app duration",
      payload: appPayload({
        [TelemetryAttribute.DurationMs]: -1,
      }),
    },
    {
      name: "fractional app duration",
      payload: appPayload({
        [TelemetryAttribute.DurationMs]: 1.5,
      }),
    },
    {
      name: "app duration above maximum",
      payload: appPayload({
        [TelemetryAttribute.DurationMs]: TelemetryDurationMsMax + 1,
      }),
    },
    {
      name: "unknown dead-end treatment",
      payload: appPayload({
        [TelemetryAttribute.DeadEndTreatment]: "branches_list_stalled",
      }),
    },
    {
      name: "unknown dead-end state",
      payload: appPayload({
        [TelemetryAttribute.DeadEndState]: "empty",
      }),
    },
    {
      name: "unknown dead-end reason",
      payload: appPayload({
        [TelemetryAttribute.DeadEndReason]: "network",
      }),
    },
    {
      name: "unknown dead-end phase",
      payload: appPayload({
        [TelemetryAttribute.DeadEndPhase]: "dismissed",
      }),
    },
    {
      name: "unknown dead-end retry outcome",
      payload: appPayload({
        [TelemetryAttribute.DeadEndRetryOutcome]: "failed",
      }),
    },
    {
      name: "negative dead-end retry attempt",
      payload: appPayload({
        [TelemetryAttribute.DeadEndRetryAttempt]: -1,
      }),
    },
    {
      name: "dead-end retry attempt above the reported ceiling",
      payload: appPayload({
        [TelemetryAttribute.DeadEndRetryAttempt]:
          DEAD_END_RETRY_ATTEMPT_MAX + 1,
      }),
    },
    {
      name: "dead-end retry offered as a string",
      payload: appPayload({
        [TelemetryAttribute.DeadEndRetryOffered]: "true",
      }),
    },
    {
      name: "http status outside the real response range",
      payload: appPayload({
        [TelemetryAttribute.HttpResponseStatusCode]: 0,
      }),
    },
    {
      name: "wrong app exception origin",
      payload: appPayload({
        [TelemetryAttribute.AppExceptionOrigin]: "worker",
      }),
    },
    {
      name: "wrong operating mode",
      payload: appPayload({
        [TelemetryAttribute.AppOperatingMode]: "co_op",
      }),
    },
    {
      name: "wrong lifecycle event",
      payload: appPayload({
        [TelemetryAttribute.AppLifecycleEvent]: "restart",
      }),
    },
    {
      name: "wrong type installation id",
      payload: appPayload({
        [TelemetryAttribute.AppInstallationId]: 123,
      }),
    },
    {
      name: "control character exception message",
      payload: appPayload({
        [TelemetryAttribute.ExceptionMessage]: "boom\nfailed",
      }),
    },
    {
      name: "installation id above Unicode maximum",
      payload: appPayload({
        [TelemetryAttribute.AppInstallationId]: overflowUnicodeText(
          TelemetryTextMaxLength.AppInstallationId
        ),
      }),
    },
    {
      name: "organization id above Unicode maximum",
      payload: appPayload({
        [TelemetryAttribute.AppOrganizationId]: overflowUnicodeText(
          TelemetryTextMaxLength.AppOrganizationId
        ),
      }),
    },
    {
      name: "control character organization id",
      payload: appPayload({
        [TelemetryAttribute.AppOrganizationId]: "org\nid",
      }),
    },
    {
      name: "deployment environment above Unicode maximum",
      payload: appPayload({
        [TelemetryAttribute.DeploymentEnvironmentName]: overflowUnicodeText(
          TelemetryTextMaxLength.DeploymentEnvironmentName
        ),
      }),
    },
    {
      name: "exception type above Unicode maximum",
      payload: appPayload({
        [TelemetryAttribute.ExceptionType]: overflowUnicodeText(
          TelemetryTextMaxLength.ExceptionType
        ),
      }),
    },
    {
      name: "exception message above Unicode maximum",
      payload: appPayload({
        [TelemetryAttribute.ExceptionMessage]: overflowUnicodeText(
          TelemetryTextMaxLength.ExceptionMessage
        ),
      }),
    },
    {
      name: "exception stacktrace above Unicode maximum",
      payload: appPayload({
        [TelemetryAttribute.ExceptionStacktrace]: overflowUnicodeText(
          TelemetryTextMaxLength.ExceptionStacktrace
        ),
      }),
    },
  ],
};
