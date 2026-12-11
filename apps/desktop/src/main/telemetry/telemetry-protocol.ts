import type { SyncLane } from "@closedloop-ai/telemetry-contract/sync";
import type {
  INVOCATION_SYNC_MISSING_PARENTS_CATEGORY,
  InvocationSyncMissingParents,
} from "@repo/api/src/types/invocation-sync-diagnostics";
import type {
  SyncLaneDeadLetteredBasis,
  SyncLaneStallKind,
} from "../../shared/sync-burndown-contract.js";
import type { TokenCostNotPricedReason } from "../../shared/token-cost.js";
import type { ProtocolEnvelope } from "../cloud/cloud-protocol.js";
import type { LocalReadFailedDiagnostics } from "./local-read-failed-diagnostics.js";
import type {
  SyncLaneGiveUpDiagnostics,
  SyncLaneReArmDiagnostics,
} from "./sync-lane-give-up-diagnostics.js";

export const TELEMETRY_MAX_FIELD_BYTES = 4096;

export type TelemetrySeverity = "info" | "warn" | "error";

export const MARKETPLACE_MANIFEST_INVALID_TELEMETRY_CATEGORY =
  "catalog.marketplace_manifest_invalid" as const;
export const MARKETPLACE_MANIFEST_VALIDATION_ERROR_NAME =
  "MarketplaceManifestValidationError" as const;
export const MARKETPLACE_MANIFEST_VALIDATION_ERROR_MESSAGE =
  "Remote marketplace manifest contained invalid plugin metadata" as const;

export type TelemetryCategory =
  | typeof MARKETPLACE_MANIFEST_INVALID_TELEMETRY_CATEGORY
  | "desktop.outbound_network_decision"
  | "desktop.shutdown_failed"
  | "electron_update.initiated"
  | "electron_update.failed"
  | "connection.established"
  | "connection.degraded"
  | "connection.lost"
  | "desktop_pop.unavailable"
  | "onboarding.popup_shown"
  | "onboarding.popup_cta_clicked"
  | "onboarding.popup_dismissed_session"
  | "onboarding.popup_dismissed_permanent"
  | "onboarding.popup_suppressed_auto"
  | "token_cost.pricing_miss"
  | "store.integrity.failure_detected"
  | "store.integrity.failure_persistent"
  | "store.integrity.recovered"
  | "store.integrity.healthy"
  | typeof INVOCATION_SYNC_MISSING_PARENTS_CATEGORY
  | "sync.durable_cursor.stalled"
  | "sync.freshest_session_lag.unmeasurable"
  | "sync.lane_stall_clock.invalid"
  | "sync.attribution.deferred"
  | "sync.lane.gave_up"
  | "sync.lane.rearmed"
  | "sync.outbox_clear_count.invalid"
  | "desktop.db_host.exited_unexpectedly"
  | "desktop.db_host.restart_exhausted"
  | "desktop.db_host.telemetry_refused"
  | "desktop.db_host.reply_rejected"
  | "collector.records_dropped"
  | "cost.harness_result_envelopes_dropped"
  | "branch_trace.items_unreadable"
  | "desktop.local_read.failed"
  | "desktop.renderer.unresponsive"
  | "desktop.renderer.load_failed"
  | "desktop.renderer.reload_budget_exhausted"
  | "store.perf.sample"
  | "store.migration.step";

export type TokenCostPricingMissSurface =
  | "synced_session"
  | "sync_resolver"
  | "branch_projection"
  | "trace_activity"
  | "imported_token_costs"
  | "component_invocation";

export type TokenCostPricingMissDiagnostics = {
  model: string;
  reason: TokenCostNotPricedReason;
  surface: TokenCostPricingMissSurface;
  sessionId?: string;
};

export type TelemetryTraceContext = {
  computeTargetId?: string;
  commandId?: string;
  operationId?: string;
  gatewaySessionId?: string;
  desktopClientVersion?: string;
  desktopBuildCommit?: string;
};

export type OutboundNetworkSurface =
  | "loop_attachment_download"
  | "deploy_health_check";

export type OutboundNetworkDecision = "allowed" | "denied";

export type OutboundNetworkDestinationClass =
  | "external"
  | "invalid"
  | "ip_literal"
  | "link_local"
  | "loopback"
  | "metadata"
  | "private"
  | "s3_path_style"
  | "s3_virtual_hosted";

export type OutboundNetworkDecisionReason =
  | "allowed"
  | "attachment_host_not_allowed"
  | "credentialed_url"
  | "deploy_host_not_allowed"
  | "invalid_url"
  | "ip_literal_not_allowed"
  | "link_local_address_not_allowed"
  | "metadata_address_not_allowed"
  | "path_style_s3_not_allowed"
  | "private_address_not_allowed"
  | "unsupported_protocol";

export type OutboundNetworkDiagnostics = {
  surface: OutboundNetworkSurface;
  decision: OutboundNetworkDecision;
  reason: OutboundNetworkDecisionReason;
  destinationClass: OutboundNetworkDestinationClass;
  protocol?: string;
  hostname?: string;
  port?: string;
  statusCode?: number;
};

export type SupportUploadReason =
  | "already_uploaded"
  | "missing_s3_state_key"
  | "missing_token"
  | "no_uploadable_files"
  | "upload_url_http_error"
  | "upload_url_malformed_response"
  | "upload_url_success_false"
  | "upload_url_missing_url"
  | "upload_url_request_failed"
  | "put_url_denied"
  | "put_http_error"
  | "put_request_failed"
  | "event_post_failed";

export type DesktopUpdateTrigger =
  | "updater-error"
  | "check-for-updates"
  | "manual-check"
  | "apply-before-downloaded"
  | "renderer-apply-update"
  | "install-blocked-read-only-volume";

export type DesktopUpdateDiagnostics = {
  trigger: DesktopUpdateTrigger;
  status?: string;
  version?: string;
  percent?: number;
  error?: string;
  downloaded?: boolean;
  readyToInstall?: boolean;
};

export type DesktopShutdownTrigger =
  | "before-quit"
  | "shutdown-sequence"
  | "shutdown-rejected"
  | "outer-hard-exit"
  | "update-install-failed";

export type DesktopShutdownDiagnostics = {
  trigger: DesktopShutdownTrigger;
  result?: "timed_out" | "failed";
  phase?: string;
  duringUpdate?: boolean;
  outerHardExit?: boolean;
  elapsedMs?: number;
  error?: string;
};

export type StoreIntegrityCheckName =
  | "quick_check"
  | "index_presence"
  | "token_parity"
  | "wal_frame_probe"
  | "invocation_telemetry"
  | "foreign_key_check"
  | "invocation_sync_outbox"
  | "storage_exhaustion"
  | "session_metadata"
  | "trace_comment_generation";

export type StoreIntegrityIssueCategory =
  | "missing_index_entry"
  | "wrong_index_entry_count"
  | "non_unique_index_entry"
  | "malformed_structure"
  | "constraint"
  | "missing_index"
  | "token_store_divergence"
  | "token_total_out_of_range"
  | "wal_probe_failure"
  | "invocation_telemetry_out_of_range"
  | "foreign_key_violation"
  | "orphaned_row"
  | "malformed_repository_default_authority"
  | "repository_default_authority_write_failure"
  | "cloud_github_overlay_write_failure"
  | "malformed_session_metadata"
  | "unreadable_invocation_sync_outbox_timestamp"
  | "abandoned_invocation_sync_outbox_part"
  | "storage_exhausted"
  | "unreadable_trace_comment_generation"
  | "other";

export type StoreIntegrityObjectType = "index" | "table" | "unknown";

export type StoreIntegrityIssue = {
  check: StoreIntegrityCheckName;
  category: StoreIntegrityIssueCategory;
  object?: string;
  objectType?: StoreIntegrityObjectType;
};

export type StoreIntegrityDiagnostics = {
  healthy: boolean;
  durationMs: number;
  checksRun: StoreIntegrityCheckName[];
  issueCount: number;
  issues: StoreIntegrityIssue[];
  truncated: boolean;
};

export type DbHostExitDiagnostics = {
  exitCode: number | null;
  crashesInWindow: number;
  backoffMs: number;
  rejectedOps: number;
  restartAlreadyInFlight: boolean;
  restartAttempts?: number;
};

export type RendererLoadFailureSource = "did_fail_load" | "preload_error";

export type RendererHealthDiagnostics = {
  reloadsInWindow: number;
  source?: RendererLoadFailureSource;
  errorCode?: number;
  detail?: string;
};

export type TelemetryDiagnostics = {
  exitCode?: number;
  logTail?: string;
  stderrTail?: string;
  exitSignal?: string;
  elapsedMs?: number;
  stdoutBytes?: number;
  abortReason?: string;
  spawnMeta?: {
    command: string;
    args: string[];
    cwd: string;
    claudeVersion?: string;
    binaryPath: string;
    authFilesExist: boolean;
    envSnapshot: Record<string, string>;
  };
  tokenUsage?: { inputTokens: number; outputTokens: number };
  desktopUpdate?: DesktopUpdateDiagnostics;
  desktopShutdown?: DesktopShutdownDiagnostics;
  outboundNetwork?: OutboundNetworkDiagnostics;
  diagnosticsVersion?: number;
  errorStack?: string;
  extra?: Record<string, unknown>;
  tokenCostPricingMiss?: TokenCostPricingMissDiagnostics;
  storeIntegrity?: StoreIntegrityDiagnostics;
  storePerf?: StorePerfDiagnostics;
  migrationStep?: MigrationStepDiagnostics;
  dbHostExit?: DbHostExitDiagnostics;
  dbHostTelemetryRefused?: DbHostTelemetryRefusedDiagnostics;
  dbHostReplyRejected?: DbHostReplyRejectedDiagnostics;
  collectorRecordsDropped?: CollectorRecordsDroppedDiagnostics;
  invocationSyncMissingParents?: InvocationSyncMissingParents;
  syncLaneStall?: SyncLaneStallDiagnostics;
  syncLaneGaveUp?: SyncLaneGiveUpDiagnostics;
  syncLaneReArmed?: SyncLaneReArmDiagnostics;
  harnessResultEnvelopesDropped?: HarnessResultEnvelopesDroppedDiagnostics;
  rendererHealth?: RendererHealthDiagnostics;
  localReadFailed?: LocalReadFailedDiagnostics;
};

export type TelemetryEventPayload = {
  severity: TelemetrySeverity;
  category: TelemetryCategory;
  message: string;
  schemaVersion?: string;
  timestamp?: string;
  trace?: TelemetryTraceContext;
  diagnostics?: TelemetryDiagnostics;
};

export type TelemetryEmitter = {
  emit(event: TelemetryEventPayload): void;
};

export interface DesktopTelemetryEvent extends ProtocolEnvelope {
  severity: TelemetrySeverity;
  category: TelemetryCategory;
  message: string;
  schemaVersion: string;
  timestamp: string;
  trace?: TelemetryTraceContext;
  diagnostics?: TelemetryDiagnostics;
}

export const WalProbeAnomalyReason = {
  MalformedRow: "malformed_row",
  ProbeThrew: "probe_threw",
} as const;
export type WalProbeAnomalyReason =
  (typeof WalProbeAnomalyReason)[keyof typeof WalProbeAnomalyReason];

export const CollectorRecordsDroppedReason = {
  UnreadableTimestamp: "unreadable_timestamp",
  SessionResponseBudget: "session_response_budget",
  TokenSeriesResponseBudget: "token_series_response_budget",
  ComponentUsagePayloadBudget: "component_usage_payload_budget",
  GenAiRequestRefused: "gen_ai_request_refused",
} as const;
export type CollectorRecordsDroppedReason =
  (typeof CollectorRecordsDroppedReason)[keyof typeof CollectorRecordsDroppedReason];

export type CollectorRecordsDroppedDiagnostics = {
  reason: CollectorRecordsDroppedReason;
  count: number;
};

export const HarnessResultEnvelopeDropReason = {
  CorruptPersistedRow: "corrupt_persisted_row",
} as const;
export type HarnessResultEnvelopeDropReason =
  (typeof HarnessResultEnvelopeDropReason)[keyof typeof HarnessResultEnvelopeDropReason];

export type HarnessResultEnvelopesDroppedDiagnostics = {
  reason: HarnessResultEnvelopeDropReason;
  count: number;
};

export const DbHostTelemetryRefusalReason = {
  NotAnObject: "not_an_object",
  InvalidSeverity: "invalid_severity",
  MissingCategory: "missing_category",
  MissingMessage: "missing_message",
  UnknownShape: "unknown_shape",
} as const;
export type DbHostTelemetryRefusalReason =
  (typeof DbHostTelemetryRefusalReason)[keyof typeof DbHostTelemetryRefusalReason];

export type DbHostTelemetryRefusedDiagnostics = {
  reason: DbHostTelemetryRefusalReason;
};

export const DbHostRejectedReplyOp = {
  FindExistingSessionIds: "sync_source.find_existing_session_ids",
  LoadSyncState: "sync_source.load_sync_state",
  LoadPendingSessionOutboxEngineState:
    "sync_source.load_pending_outbox_retry_state",
  LoadPendingOutboxRetryState: "sync_source.load_pending_outbox_retry_state",
  LoadPendingOutboxIds: "sync_source.load_pending_outbox_ids",
  ReEnqueueRecoveredDeadLetter: "sync_source.re_enqueue_recovered_dead_letter",
  FindLocallyOversizedSessions: "sync_source.find_locally_oversized_sessions",
} as const;

export type DbHostRejectedReplyOp =
  (typeof DbHostRejectedReplyOp)[keyof typeof DbHostRejectedReplyOp];

export type DbHostReplyRejectedDiagnostics = {
  op: DbHostRejectedReplyOp;
};

export const SqlStatementFamily = {
  Select: "select",
  Insert: "insert",
  Update: "update",
  Delete: "delete",
  Pragma: "pragma",
  Ddl: "ddl",
  Transaction: "transaction",
  Other: "other",
} as const;

export type SqlStatementFamily =
  (typeof SqlStatementFamily)[keyof typeof SqlStatementFamily];

export const MigrationStepOutcome = {
  Applied: "applied",
  Reapplied: "reapplied",
  Failed: "failed",
} as const;

export type MigrationStepOutcome =
  (typeof MigrationStepOutcome)[keyof typeof MigrationStepOutcome];

export type QueryPerfFamilyDiagnostics = {
  family: SqlStatementFamily;
  count: number;
  slowCount: number;
  maxDurationMs: number;
  buckets: number[];
};

export type StorePerfDiagnostics = {
  windowMs: number;
  slowQueryThresholdMs: number;
  bucketBoundsMs: number[];
  families: QueryPerfFamilyDiagnostics[];
  dbSizeBytes?: number;
  walSizeBytes?: number;
};

export type MigrationStepDiagnostics = {
  name: string;
  outcome: MigrationStepOutcome;
  durationMs: number;
};

export const SYNC_LANE_STALL_UNKNOWN = "unknown";

export type SyncLaneStallDiagnostics = {
  lane: SyncLane | typeof SYNC_LANE_STALL_UNKNOWN;
  kind: SyncLaneStallKind;
  workCompletedSincePrevious: number;
  deadLetteredCount: number;
  deadLetteredBasis?: SyncLaneDeadLetteredBasis;
  durableCursorAgeMs?: number;
  itemsRemaining?: number;
  itemsRemainingIsLowerBound?: boolean;
  queueRowsClearedSincePrevious?: number;
};
