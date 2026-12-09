import { log } from "@repo/observability/log";
import { BranchMaterializationRetryReason } from "./branch-materialization-retry-policy";

export const BRANCH_MATERIALIZATION_RETRY_EVENT =
  "session_branch_materialization_retry";

export const BranchMaterializationRetryTerminalReason = {
  AttemptsExhausted: "attempts_exhausted",
  ConflictingAuthority: "conflicting_authority",
  CorruptState: "corrupt_state",
  CrossOrganization: "cross_organization",
  DefaultBranch: "default_branch",
  IdentityMismatch: "identity_mismatch",
  NotPushed: "not_pushed",
  SourceMissing: "source_missing",
} as const;
export type BranchMaterializationRetryTerminalReason =
  (typeof BranchMaterializationRetryTerminalReason)[keyof typeof BranchMaterializationRetryTerminalReason];

export const BranchMaterializationRetryEventOutcome = {
  Queued: "queued",
  Terminal: "terminal",
  DeadLetter: "dead_letter",
} as const;
export type BranchMaterializationRetryEventOutcome =
  (typeof BranchMaterializationRetryEventOutcome)[keyof typeof BranchMaterializationRetryEventOutcome];

export type BranchMaterializationRetryEvent = {
  organizationId: string;
  retryId: string;
  sourceArtifactId: string;
  repositoryFullName: string;
  branchName: string;
  outcome: BranchMaterializationRetryEventOutcome;
  attempts: number;
  reason:
    | BranchMaterializationRetryReason
    | BranchMaterializationRetryTerminalReason;
};

export function emitBranchMaterializationRetryEvent(
  event: BranchMaterializationRetryEvent
): boolean {
  if (
    !(
      nonEmpty(event.organizationId) &&
      nonEmpty(event.retryId) &&
      nonEmpty(event.sourceArtifactId) &&
      nonEmpty(event.repositoryFullName) &&
      nonEmpty(event.branchName) &&
      validOutcome(event.outcome) &&
      validOutcomeReason(event.outcome, event.reason) &&
      Number.isSafeInteger(event.attempts)
    ) ||
    event.attempts < 0
  ) {
    return false;
  }

  const payload = {
    organizationId: event.organizationId,
    retryId: event.retryId,
    sourceArtifactId: event.sourceArtifactId,
    repositoryFullName: event.repositoryFullName,
    branchName: event.branchName,
    outcome: event.outcome,
    attempts: event.attempts,
    reason: event.reason,
  };
  if (event.outcome === BranchMaterializationRetryEventOutcome.Queued) {
    log.warn(BRANCH_MATERIALIZATION_RETRY_EVENT, payload);
    return true;
  }
  log.error(BRANCH_MATERIALIZATION_RETRY_EVENT, payload);
  return true;
}

export function classifyBranchMaterializationRetryFailure(
  error: unknown
): "error" | "non_error" {
  return error instanceof Error ? "error" : "non_error";
}

function nonEmpty(value: string): boolean {
  return value.trim().length > 0;
}

function validOutcome(
  value: string
): value is BranchMaterializationRetryEventOutcome {
  return Object.values(BranchMaterializationRetryEventOutcome).includes(
    value as BranchMaterializationRetryEventOutcome
  );
}

function validOutcomeReason(
  outcome: BranchMaterializationRetryEventOutcome,
  reason:
    | BranchMaterializationRetryReason
    | BranchMaterializationRetryTerminalReason
): boolean {
  if (outcome === BranchMaterializationRetryEventOutcome.Queued) {
    return reason === BranchMaterializationRetryReason.AuthorityUnavailable;
  }
  return isBranchMaterializationRetryTerminalReason(reason);
}

export const BranchMaterializationRetryTerminalClass = {
  Condition: "condition",
  Identity: "identity",
} as const;
export type BranchMaterializationRetryTerminalClass =
  (typeof BranchMaterializationRetryTerminalClass)[keyof typeof BranchMaterializationRetryTerminalClass];

const BRANCH_TERMINAL_REASON_CLASS: Record<
  BranchMaterializationRetryTerminalReason,
  BranchMaterializationRetryTerminalClass
> = {
  [BranchMaterializationRetryTerminalReason.AttemptsExhausted]:
    BranchMaterializationRetryTerminalClass.Condition,
  [BranchMaterializationRetryTerminalReason.ConflictingAuthority]:
    BranchMaterializationRetryTerminalClass.Condition,
  [BranchMaterializationRetryTerminalReason.CorruptState]:
    BranchMaterializationRetryTerminalClass.Identity,
  [BranchMaterializationRetryTerminalReason.CrossOrganization]:
    BranchMaterializationRetryTerminalClass.Identity,
  [BranchMaterializationRetryTerminalReason.DefaultBranch]:
    BranchMaterializationRetryTerminalClass.Condition,
  [BranchMaterializationRetryTerminalReason.IdentityMismatch]:
    BranchMaterializationRetryTerminalClass.Identity,
  [BranchMaterializationRetryTerminalReason.NotPushed]:
    BranchMaterializationRetryTerminalClass.Condition,
  [BranchMaterializationRetryTerminalReason.SourceMissing]:
    BranchMaterializationRetryTerminalClass.Identity,
};

export function isBranchMaterializationRetryTerminalReason(
  value: unknown
): value is BranchMaterializationRetryTerminalReason {
  return (
    typeof value === "string" &&
    Object.values(BranchMaterializationRetryTerminalReason).includes(
      value as BranchMaterializationRetryTerminalReason
    )
  );
}

export function isRevivableBranchMaterializationTerminalReason(
  reason: unknown
): boolean {
  return (
    isBranchMaterializationRetryTerminalReason(reason) &&
    BRANCH_TERMINAL_REASON_CLASS[reason] ===
      BranchMaterializationRetryTerminalClass.Condition
  );
}
