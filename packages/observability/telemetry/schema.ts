import { DESKTOP_BUILD_COMMIT_PATTERN } from "@repo/api/src/types/desktop-build-commit";
import { invocationSyncMissingParentsSchema } from "@repo/api/src/types/invocation-sync-diagnostics";
import { z } from "zod";
import { COLLECTOR_RECORDS_DROPPED_REASON } from "./collector-records-dropped-reason";
import { dbHostReplyRejectedDiagnosticsSchema } from "./db-host-reply-rejection-reason";
import { dbHostTelemetryRefusedDiagnosticsSchema } from "./db-host-telemetry-refusal-reason";
import { decisionTableVerificationDiagnosticsSchema } from "./decision-table-verification";
import {
  desktopShutdownDiagnosticsSchema,
  desktopUpdateDiagnosticsSchema,
  supportUploadDiagnosticsSchema,
} from "./desktop-lifecycle-triggers";
import { harnessResultEnvelopesDroppedDiagnosticsSchema } from "./harness-result-envelope-drop-reason";
import { LOCAL_READ_FAILED_READ } from "./local-read-failed-read";
import { outboundNetworkDiagnosticsSchema } from "./outbound-network";
import { RENDERER_LOAD_FAILURE_SOURCE } from "./renderer-load-failure-source";
import {
  MIGRATION_STEP_OUTCOME,
  SQL_STATEMENT_FAMILIES,
  SQL_STATEMENT_FAMILY,
  STORE_INTEGRITY_CHECK_NAME,
  STORE_INTEGRITY_CHECKS_RUN,
  STORE_INTEGRITY_ISSUE_CATEGORY,
  storageExhaustedObjectIsBounded,
} from "./store-integrity";
import { tolerantDesktopTelemetryValue } from "./tolerant-desktop-value";

export const ErrorClass = {
  Connection: "connection",
  Protocol: "protocol",
  Approval: "approval",
  Sandbox: "sandbox",
  Execution: "execution",
  Deployment: "deployment",
} as const;

export type ErrorClass = (typeof ErrorClass)[keyof typeof ErrorClass];

const REDACTED_GATEWAY_SESSION_ID_RE = /^[0-9a-f]{12}$/;
const gatewaySessionIdSchema = z.union([
  z.uuid(),
  z.string().regex(REDACTED_GATEWAY_SESSION_ID_RE),
]);

const desktopBuildCommitSchema = z
  .string()
  .regex(DESKTOP_BUILD_COMMIT_PATTERN)
  .optional()
  .catch(undefined);

export const telemetryTraceContextSchema = z.object({
  commandId: z.string(),
  operationId: z.string(),
  computeTargetId: z.string(),
  gatewaySessionId: gatewaySessionIdSchema,
  loopSessionId: z.uuid().optional(),
  loopId: z.string().optional(),
  jobId: z.string().optional(),
  requestId: z.string().optional(),
  environment: z.string().optional(),
  serverVersion: z.string().optional(),
  pluginVersion: z.string().optional(),
  schemaVersion: z.string(),
  desktopClientVersion: z.string().optional(),
  desktopBuildCommit: desktopBuildCommitSchema,
  gatewayProtocolVersion: z.string().optional(),
});

export type TelemetryTraceContext = z.infer<typeof telemetryTraceContextSchema>;

export const loopPerfEventDiagnosticsSchema = z
  .object({ event: z.string().optional() })
  .passthrough();

export type LoopPerfEventDiagnostics = z.infer<
  typeof loopPerfEventDiagnosticsSchema
>;

const SYNC_STALL_UNKNOWN = "unknown";

const SYNC_LANE = z.union([
  z.enum([
    "session_metadata",
    "invocation_parts",
    "transcript_archive",
    "component_inventory",
    "trace_comments",
    "routine",
  ]),
  z.string().transform(() => SYNC_STALL_UNKNOWN),
]);

const SYNC_LANE_STALL_KIND = z.union([
  z.enum([
    "cursor_frozen",
    "no_progress",
    "gate_shut_with_backlog",
    "resume_read_failed",
  ]),
  z.string().transform(() => SYNC_STALL_UNKNOWN),
]);

const SYNC_LANE_DEAD_LETTERED_BASIS = z.union([
  z.enum([
    "queue_status_count",
    "abandoned_id_ledger",
    "no_dead_letter_state",
    "unmeasured",
  ]),
  z.string().transform(() => SYNC_STALL_UNKNOWN),
]);

const SYNC_LANE_GIVE_UP_REASON = z.union([
  z.enum([
    "ack_clear_failed",
    "ack_omitted",
    "ack_timeout",
    "generation_conflict",
    "part_conflict",
    "protocol_unsupported",
    "rate_limited",
    "session_missing",
    "source_missing",
    "transport_timeout",
    "transport_unavailable",
    "ingestion_failed",
    "upload_conflict",
    "validation_failed",
    "feature_disabled",
    "locally_oversized",
    "target_not_owned",
    "transport_error",
    "unauthenticated",
    "unhydratable",
    "lane_gave_up",
    "local_read_failed",
  ]),
  z.string().transform(() => SYNC_STALL_UNKNOWN),
]);

const SYNC_LANE_REARM_TRIGGER = z.union([
  z.enum(["event", "window"]),
  z.string().transform(() => SYNC_STALL_UNKNOWN),
]);

const SYNC_LANE_GIVE_UP_SOURCE = z.union([
  z.enum(["environmental_gate", "row_ceiling"]),
  z.string().transform(() => SYNC_STALL_UNKNOWN),
]);

export const lifecycleDiagnosticsSchema = z
  .object({ command: z.string().optional() })
  .passthrough();

export const TokenCostPricingMissSurface = {
  SyncedSession: "synced_session",
  SyncResolver: "sync_resolver",
  BranchProjection: "branch_projection",
  TraceActivity: "trace_activity",
  ImportedTokenCosts: "imported_token_costs",
  ComponentInvocation: "component_invocation",
  Unknown: "unknown",
} as const;

export type TokenCostPricingMissSurface =
  (typeof TokenCostPricingMissSurface)[keyof typeof TokenCostPricingMissSurface];

export const desktopTelemetryDiagnosticsSchema = z.object({
  logTail: z.string().optional(),
  exitCode: z.number().optional(),
  planSource: z
    .object({
      source: z.enum([
        "raw-artifact",
        "local-plan-json",
        "imported-plan-compat",
      ]),
      rawPlanPayload: z.boolean(),
      rawPlanAligned: z.boolean(),
      localPlanJsonPresent: z.boolean(),
      localPlanJsonAligned: z.boolean(),
      importedPlanFileStaged: z.boolean(),
      closedLoopPlanFileSet: z.boolean(),
      planArtifactContentLength: z.number(),
      rawPlanContentLength: z.number().nullable().optional(),
      planArtifactContentHash: z.string().nullable().optional(),
      rawPlanContentHash: z.string().nullable().optional(),
    })
    .optional(),
  tokenUsage: z
    .object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      cacheCreationInputTokens: z.number().optional(),
      cacheReadInputTokens: z.number().optional(),
    })
    .optional(),
  stderrTail: z.string().optional(),
  exitSignal: z.string().optional(),
  elapsedMs: z.number().optional(),
  stdoutBytes: z.number().optional(),
  abortReason: z.string().optional(),
  diagnosticsVersion: z.number().optional(),
  decisionTableVerification:
    decisionTableVerificationDiagnosticsSchema.optional(),
  desktopUpdate: desktopUpdateDiagnosticsSchema.optional(),
  desktopShutdown: desktopShutdownDiagnosticsSchema.optional(),
  pluginUpdate: z
    .object({
      pluginIds: z.array(z.string().max(80)).max(6),
      versionsBefore: z.record(z.string().max(80), z.string().max(64)),
      versionsAfter: z.record(z.string().max(80), z.string().max(64)),
      outcomes: z.record(
        z.string().max(80),
        z.enum(["success", "failed", "timeout", "skipped"])
      ),
      durationMs: z.number().nonnegative(),
      command: z.literal("claude plugin update"),
      scope: z.literal("user"),
      exitCode: z.number().optional(),
      failureReason: z
        .enum([
          "command_failed",
          "timeout",
          "still_outdated",
          "cli_unavailable",
          "manifest_unavailable",
          "unknown",
        ])
        .optional(),
      stderrTail: z.string().max(512).optional(),
    })
    .strip()
    .optional(),
  outboundNetwork: outboundNetworkDiagnosticsSchema.optional(),
  supportUpload: supportUploadDiagnosticsSchema.optional(),
  loopPerf: loopPerfEventDiagnosticsSchema.optional(),
  lifecycle: lifecycleDiagnosticsSchema.optional(),
  tokenCostPricingMiss: z
    .object({
      model: z.string().max(120),
      reason: z.enum(["unknown_model", "no_match", "compute_error"]),
      surface: tolerantDesktopTelemetryValue(TokenCostPricingMissSurface),
      sessionId: z.string().max(200).optional(),
    })
    .optional(),
  storeIntegrity: z
    .object({
      healthy: z.boolean(),
      durationMs: z.number().int().nonnegative(),
      checksRun: STORE_INTEGRITY_CHECKS_RUN,
      issueCount: z.number().int().nonnegative(),
      issues: z
        .array(
          z
            .object({
              check: STORE_INTEGRITY_CHECK_NAME,
              category: STORE_INTEGRITY_ISSUE_CATEGORY,
              object: z.string().max(128).optional(),
              objectType: z.enum(["index", "table", "unknown"]).optional(),
            })
            .strip()
            .superRefine(storageExhaustedObjectIsBounded)
        )
        .max(64),
      truncated: z.boolean(),
    })
    .strip()
    .optional(),
  storePerf: z
    .object({
      windowMs: z.number().int().nonnegative(),
      slowQueryThresholdMs: z.number().nonnegative(),
      bucketBoundsMs: z.array(z.number().nonnegative()).max(32),
      families: z
        .array(
          z
            .object({
              family: SQL_STATEMENT_FAMILY,
              count: z.number().int().positive(),
              slowCount: z.number().int().nonnegative(),
              maxDurationMs: z.number().int().nonnegative(),
              buckets: z.array(z.number().int().nonnegative()).max(33),
            })
            .strip()
        )
        .max(SQL_STATEMENT_FAMILIES.length),
      dbSizeBytes: z.number().int().nonnegative().optional(),
      walSizeBytes: z.number().int().nonnegative().optional(),
    })
    .strip()
    .optional(),
  migrationStep: z
    .object({
      name: z.string().max(128),
      outcome: MIGRATION_STEP_OUTCOME,
      durationMs: z.number().int().nonnegative(),
    })
    .strip()
    .optional(),
  spawnMeta: z
    .object({
      command: z.string(),
      args: z.array(z.string()),
      cwd: z.string(),
      claudeVersion: z.string().optional(),
      binaryPath: z.string(),
      authFilesExist: z.boolean(),
      envSnapshot: z.record(z.string(), z.string()),
    })
    .optional(),
  dbHostExit: z
    .object({
      exitCode: z.number().int().nullable(),
      crashesInWindow: z.number().int().nonnegative(),
      backoffMs: z.number().int().nonnegative(),
      rejectedOps: z.number().int().nonnegative(),
      restartAlreadyInFlight: z.boolean(),
      restartAttempts: z.number().int().nonnegative().optional(),
    })
    .strip()
    .optional(),
  collectorRecordsDropped: z
    .object({
      reason: COLLECTOR_RECORDS_DROPPED_REASON,
      count: z.number().int().positive(),
    })
    .strip()
    .optional(),
  invocationSyncMissingParents: invocationSyncMissingParentsSchema.optional(),
  syncLaneStall: z
    .object({
      lane: SYNC_LANE,
      kind: SYNC_LANE_STALL_KIND,
      workCompletedSincePrevious: z.number().int().nonnegative(),
      deadLetteredCount: z.number().int().nonnegative(),
      deadLetteredBasis: SYNC_LANE_DEAD_LETTERED_BASIS.optional(),
      durableCursorAgeMs: z.number().int().nonnegative().optional(),
      itemsRemaining: z.number().int().nonnegative().optional(),
      itemsRemainingIsLowerBound: z.boolean().optional(),
      queueRowsClearedSincePrevious: z.number().int().nonnegative().optional(),
    })
    .strip()
    .optional(),
  dbHostTelemetryRefused: dbHostTelemetryRefusedDiagnosticsSchema,
  dbHostReplyRejected: dbHostReplyRejectedDiagnosticsSchema,
  harnessResultEnvelopesDropped: harnessResultEnvelopesDroppedDiagnosticsSchema,
  rendererHealth: z
    .object({
      reloadsInWindow: z.number().int().nonnegative(),
      source: RENDERER_LOAD_FAILURE_SOURCE.optional(),
      errorCode: z.number().int().optional(),
      detail: z.string().max(512).optional(),
    })
    .strip()
    .optional(),
  localReadFailed: z
    .object({ read: LOCAL_READ_FAILED_READ })
    .strip()
    .optional(),
  syncLaneGaveUp: z
    .object({
      lane: SYNC_LANE,
      reason: SYNC_LANE_GIVE_UP_REASON.optional(),
      source: SYNC_LANE_GIVE_UP_SOURCE.optional(),
      stalledForMs: z.number().int().nonnegative().optional(),
      itemsOwed: z.number().int().nonnegative().optional(),
      deadLetteredCount: z.number().int().nonnegative().optional(),
    })
    .strip()
    .optional(),
  syncLaneReArmed: z
    .object({
      lane: SYNC_LANE,
      trigger: SYNC_LANE_REARM_TRIGGER.optional(),
      gaveUpForMs: z.number().int().nonnegative().optional(),
    })
    .strip()
    .optional(),
});

export type TelemetryDiagnostics = z.infer<
  typeof desktopTelemetryDiagnosticsSchema
>;

export const desktopTelemetryEventInputSchema = z.object({
  schemaVersion: z.string(),
  category: z.string(),
  severity: z.string(),
  timestamp: z.string(),
  trace: z.object({
    commandId: z.string(),
    operationId: z.string(),
    computeTargetId: z.string(),
    gatewaySessionId: gatewaySessionIdSchema.optional(),
    loopSessionId: z.uuid().optional().catch(undefined),
    sessionId: z.uuid().optional(),
    loopId: z.string().optional(),
    jobId: z.string().optional(),
    requestId: z.string().optional(),
    environment: z.string().optional(),
    serverVersion: z.string().optional(),
    pluginVersion: z.string().optional(),
    desktopClientVersion: z.string().optional(),
    desktopBuildCommit: desktopBuildCommitSchema,
    gatewayProtocolVersion: z.string().optional(),
  } satisfies Record<
    Exclude<keyof TelemetryTraceContext, "schemaVersion"> | "sessionId",
    z.ZodTypeAny
  >),
  diagnostics: desktopTelemetryDiagnosticsSchema.optional(),
  message: z.string().optional(),
  errorClass: z.string().optional(),
});

type DesktopTelemetryEventInput = z.infer<
  typeof desktopTelemetryEventInputSchema
>;

export const desktopTelemetryEventSchema =
  desktopTelemetryEventInputSchema.transform(
    (raw: DesktopTelemetryEventInput) => {
      const { sessionId, loopSessionId, desktopBuildCommit, ...restTrace } =
        raw.trace;
      return {
        schemaVersion: raw.schemaVersion,
        category: raw.category,
        severity: raw.severity,
        timestamp: raw.timestamp,
        trace: {
          ...restTrace,
          ...(desktopBuildCommit !== undefined && { desktopBuildCommit }),
          loopSessionId: loopSessionId ?? sessionId,
        },
        diagnostics: raw.diagnostics,
        message: raw.message,
        errorClass: raw.errorClass,
      };
    }
  );

export type DesktopTelemetryEvent = z.infer<typeof desktopTelemetryEventSchema>;
