import { z } from "zod";
import { tolerantDesktopTelemetryValue } from "./tolerant-desktop-value";

export const StoreIntegrityCheckName = {
  QuickCheck: "quick_check",
  IndexPresence: "index_presence",
  TokenParity: "token_parity",
  WalFrameProbe: "wal_frame_probe",
  InvocationTelemetry: "invocation_telemetry",
  ForeignKeyCheck: "foreign_key_check",
  RepositoryDefaultAuthority: "repository_default_authority",
  InvocationSyncOutbox: "invocation_sync_outbox",
  StorageExhaustion: "storage_exhaustion",
  CloudGithubOverlay: "cloud_github_overlay",
  SessionMetadata: "session_metadata",
  TraceCommentGeneration: "trace_comment_generation",
  Unknown: "unknown",
} as const;

export type StoreIntegrityCheckName =
  (typeof StoreIntegrityCheckName)[keyof typeof StoreIntegrityCheckName];

export const StoreIntegrityIssueCategory = {
  MissingIndexEntry: "missing_index_entry",
  WrongIndexEntryCount: "wrong_index_entry_count",
  NonUniqueIndexEntry: "non_unique_index_entry",
  MalformedStructure: "malformed_structure",
  Constraint: "constraint",
  MissingIndex: "missing_index",
  TokenStoreDivergence: "token_store_divergence",
  TokenTotalOutOfRange: "token_total_out_of_range",
  WalProbeFailure: "wal_probe_failure",
  InvocationTelemetryOutOfRange: "invocation_telemetry_out_of_range",
  ForeignKeyViolation: "foreign_key_violation",
  OrphanedRow: "orphaned_row",
  MalformedRepositoryDefaultAuthority: "malformed_repository_default_authority",
  RepositoryDefaultAuthorityWriteFailure:
    "repository_default_authority_write_failure",
  UnreadableInvocationSyncOutboxTimestamp:
    "unreadable_invocation_sync_outbox_timestamp",
  AbandonedInvocationSyncOutboxPart: "abandoned_invocation_sync_outbox_part",
  StorageExhausted: "storage_exhausted",
  CloudGithubOverlayWriteFailure: "cloud_github_overlay_write_failure",
  MalformedSessionMetadata: "malformed_session_metadata",
  UnreadableTraceCommentGeneration: "unreadable_trace_comment_generation",
  Other: "other",
} as const;

export type StoreIntegrityIssueCategory =
  (typeof StoreIntegrityIssueCategory)[keyof typeof StoreIntegrityIssueCategory];

export const StorageExhaustionReason = {
  SqliteFull: "sqlite_full",
  Enospc: "enospc",
  Unattributed: "unattributed",
} as const;

export type StorageExhaustionReason =
  (typeof StorageExhaustionReason)[keyof typeof StorageExhaustionReason];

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

export const SQL_STATEMENT_FAMILIES = Object.values(SqlStatementFamily);

export const SQL_STATEMENT_FAMILY = z.enum(SQL_STATEMENT_FAMILIES);

export const MIGRATION_STEP_OUTCOME = z.enum(
  Object.values(MigrationStepOutcome)
);

export const STORE_INTEGRITY_CHECK_NAMES = Object.values(
  StoreIntegrityCheckName
);

export const STORE_INTEGRITY_CHECK_NAME = tolerantDesktopTelemetryValue(
  StoreIntegrityCheckName
);

export const STORE_INTEGRITY_ISSUE_CATEGORY = z.enum(
  Object.values(StoreIntegrityIssueCategory)
);

export const STORE_INTEGRITY_CHECKS_RUN = z.preprocess(
  foldCheckNamesToDistinct,
  z.array(STORE_INTEGRITY_CHECK_NAME).max(STORE_INTEGRITY_CHECK_NAMES.length)
);

export const STORAGE_EXHAUSTION_REASONS: readonly string[] = Object.values(
  StorageExhaustionReason
);

export function storageExhaustedObjectIsBounded(
  issue: { category: string; object?: string },
  ctx: z.RefinementCtx
): void {
  if (
    issue.category !== StoreIntegrityIssueCategory.StorageExhausted ||
    issue.object === undefined ||
    STORAGE_EXHAUSTION_REASONS.includes(issue.object)
  ) {
    return;
  }
  ctx.addIssue({
    code: "custom",
    path: ["object"],
    message: `storage_exhausted object must be one of ${STORAGE_EXHAUSTION_REASONS.join(" | ")}`,
  });
}

function foldCheckNamesToDistinct(value: unknown): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  const seen = new Set<string>();
  const folded: unknown[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      folded.push(entry);
      continue;
    }
    const name = KNOWN_CHECK_NAMES.has(entry)
      ? entry
      : StoreIntegrityCheckName.Unknown;
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    folded.push(name);
  }
  return folded;
}

const KNOWN_CHECK_NAMES = new Set<string>(STORE_INTEGRITY_CHECK_NAMES);
