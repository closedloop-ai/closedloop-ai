import {
  AgentComponentInvocationSyncRejectReason,
  type AgentComponentInvocationSyncRejectReason as InvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import {
  isSyncRetryBudgetSpent,
  SyncRetryBudgetKind,
} from "../../shared/sync-retry-budget.js";
import { AgentComponentInvocationSyncLocalError } from "./agent-component-invocation-sync-constants.js";
import { DEAD_LETTER_RETRY_MAX_MS } from "./agent-session-sync-backoff-policy.js";

export const RETRY_BASE_MS = 30_000;
export const RETRY_MAX_MS = 15 * 60_000;

export const PERMANENT_REJECTION_MAX_ATTEMPTS = 5;
export const INVOCATION_DEAD_LETTER_RECOVERY_MAX_CYCLES = 3;
export const INVOCATION_ACK_MISMATCH_REASON = "ack_mismatch" as const;
export const InvocationRowRetryDeadLetterCause = {
  AckMismatch: INVOCATION_ACK_MISMATCH_REASON,
} as const;
export type InvocationRowRetryDeadLetterCause =
  (typeof InvocationRowRetryDeadLetterCause)[keyof typeof InvocationRowRetryDeadLetterCause];
export const InvocationDeadLetterRecoveryCause = {
  ValidationFailed: AgentComponentInvocationSyncRejectReason.ValidationFailed,
  PartConflict: AgentComponentInvocationSyncRejectReason.PartConflict,
  GenerationConflict:
    AgentComponentInvocationSyncRejectReason.GenerationConflict,
  AckMismatch: InvocationRowRetryDeadLetterCause.AckMismatch,
  EnvironmentalStallExhausted:
    AgentComponentInvocationSyncLocalError.EnvironmentalStallExhausted,
} as const;
export type InvocationDeadLetterRecoveryCause =
  (typeof InvocationDeadLetterRecoveryCause)[keyof typeof InvocationDeadLetterRecoveryCause];
export const INVOCATION_DEAD_LETTER_RECOVERY_CAUSES = Object.values(
  InvocationDeadLetterRecoveryCause
);

export const SESSION_MISSING_MAX_RETRY_AGE_MS = 3 * DEAD_LETTER_RETRY_MAX_MS;

const SESSION_MISSING_TERMINAL_ATTEMPTS = 1;

export const SESSION_MISSING_INVALID_TIMESTAMP_MAX_ATTEMPTS = 5;

export type InvocationRejectionBudget = {
  permanent: boolean;
  maxAttempts: number;
  sessionMissingHorizon?: SessionMissingRetryHorizon;
};

const TRANSIENT_REJECTION_BUDGET: InvocationRejectionBudget = {
  permanent: false,
  maxAttempts: PERMANENT_REJECTION_MAX_ATTEMPTS,
};

const REJECTION_BUDGETS: Record<
  InvocationSyncRejectReason,
  InvocationRejectionBudget
> = {
  [AgentComponentInvocationSyncRejectReason.SessionMissing]: {
    permanent: true,
    maxAttempts: SESSION_MISSING_TERMINAL_ATTEMPTS,
  },
  [AgentComponentInvocationSyncRejectReason.ValidationFailed]: {
    permanent: true,
    maxAttempts: PERMANENT_REJECTION_MAX_ATTEMPTS,
  },
  [AgentComponentInvocationSyncRejectReason.PartConflict]: {
    permanent: true,
    maxAttempts: PERMANENT_REJECTION_MAX_ATTEMPTS,
  },
  [AgentComponentInvocationSyncRejectReason.GenerationConflict]: {
    permanent: true,
    maxAttempts: PERMANENT_REJECTION_MAX_ATTEMPTS,
  },
  [AgentComponentInvocationSyncRejectReason.ProtocolUnsupported]:
    TRANSIENT_REJECTION_BUDGET,
  [AgentComponentInvocationSyncRejectReason.IngestionFailed]:
    TRANSIENT_REJECTION_BUDGET,
  [AgentComponentInvocationSyncRejectReason.RateLimited]:
    TRANSIENT_REJECTION_BUDGET,
};

export const SessionMissingRetryHorizon = {
  Within: "within",
  Outlived: "outlived",
  InvalidTimestamp: "invalid_timestamp",
} as const;
export type SessionMissingRetryHorizon =
  (typeof SessionMissingRetryHorizon)[keyof typeof SessionMissingRetryHorizon];

export function classifySessionMissingRetryHorizon(
  createdAt: string,
  nowMs: number
): SessionMissingRetryHorizon {
  if (!isReadableRowTimestamp(createdAt)) {
    return SessionMissingRetryHorizon.InvalidTimestamp;
  }
  const createdMs = Date.parse(createdAt);
  if (!isPlausibleRowCreationInstant(createdMs, nowMs)) {
    return SessionMissingRetryHorizon.InvalidTimestamp;
  }
  const outlived = isSyncRetryBudgetSpent(
    {
      kind: SyncRetryBudgetKind.Age,
      ageHorizonMs: SESSION_MISSING_MAX_RETRY_AGE_MS,
    },
    { attemptCount: 0, originMs: createdMs, nowMs }
  );
  if (outlived) {
    return SessionMissingRetryHorizon.Outlived;
  }
  return SessionMissingRetryHorizon.Within;
}

const SESSION_MISSING_HORIZON_BUDGETS: Record<
  SessionMissingRetryHorizon,
  InvocationRejectionBudget
> = {
  [SessionMissingRetryHorizon.Within]: {
    permanent: false,
    maxAttempts: SESSION_MISSING_TERMINAL_ATTEMPTS,
  },
  [SessionMissingRetryHorizon.Outlived]: {
    permanent: true,
    maxAttempts: SESSION_MISSING_TERMINAL_ATTEMPTS,
  },
  [SessionMissingRetryHorizon.InvalidTimestamp]: {
    permanent: true,
    maxAttempts: SESSION_MISSING_INVALID_TIMESTAMP_MAX_ATTEMPTS,
  },
};

export function rejectionBudgetForRow(input: {
  reason: InvocationSyncRejectReason;
  createdAt: string;
  nowMs: number;
}): InvocationRejectionBudget {
  if (!Object.hasOwn(REJECTION_BUDGETS, input.reason)) {
    return TRANSIENT_REJECTION_BUDGET;
  }
  if (
    input.reason !== AgentComponentInvocationSyncRejectReason.SessionMissing
  ) {
    return REJECTION_BUDGETS[input.reason];
  }
  const horizon = classifySessionMissingRetryHorizon(
    input.createdAt,
    input.nowMs
  );
  return {
    ...SESSION_MISSING_HORIZON_BUDGETS[horizon],
    sessionMissingHorizon: horizon,
  };
}

export function isInvocationEnvironmentalRejectionReason(
  reason: InvocationSyncRejectReason
): boolean {
  if (!Object.hasOwn(REJECTION_BUDGETS, reason)) {
    return true;
  }
  return (
    reason !== AgentComponentInvocationSyncRejectReason.SessionMissing &&
    !REJECTION_BUDGETS[reason].permanent
  );
}

export function isInvocationDeadLetterRecoveryCause(
  cause: string | null
): boolean {
  return INVOCATION_DEAD_LETTER_RECOVERY_CAUSES.includes(
    cause as InvocationDeadLetterRecoveryCause
  );
}

export function isReadableRowTimestamp(createdAt: string): boolean {
  return Number.isFinite(Date.parse(createdAt));
}

const SESSION_MISSING_TERMINAL_CAUSES: Record<
  SessionMissingRetryHorizon,
  AgentComponentInvocationSyncLocalError | undefined
> = {
  [SessionMissingRetryHorizon.Within]: undefined,
  [SessionMissingRetryHorizon.Outlived]:
    AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted,
  [SessionMissingRetryHorizon.InvalidTimestamp]:
    AgentComponentInvocationSyncLocalError.CorruptCreatedAt,
};

export function terminalCauseForRejection(input: {
  ackReason: string;
  horizon: SessionMissingRetryHorizon | undefined;
}): string {
  if (input.horizon === undefined) {
    return input.ackReason;
  }
  return SESSION_MISSING_TERMINAL_CAUSES[input.horizon] ?? input.ackReason;
}

export const SESSION_MISSING_FUTURE_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export const SESSION_MISSING_MIN_PLAUSIBLE_CREATED_AT_MS = Date.parse(
  "2020-01-01T00:00:00.000Z"
);

function isPlausibleRowCreationInstant(
  createdMs: number,
  nowMs: number
): boolean {
  return (
    createdMs > SESSION_MISSING_MIN_PLAUSIBLE_CREATED_AT_MS &&
    nowMs - createdMs > -SESSION_MISSING_FUTURE_SKEW_TOLERANCE_MS
  );
}
