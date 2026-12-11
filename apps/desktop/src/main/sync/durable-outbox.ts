import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import {
  isSyncRetryBudgetSpent,
  SyncRetryBudgetKind,
} from "../../shared/sync-retry-budget.js";

export function readyOutboxWhere(
  sourceKey: string,
  nowIso: string
): {
  sourceKey: string;
  status: OutboxStatus;
  OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: string } }];
} {
  return {
    sourceKey,
    status: OutboxStatus.Pending,
    OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: nowIso } }],
  };
}

export type InvocationOutboxExtensionFields = {
  permanentAttemptCount: number;
  laneStalledSince: string | null;
  deadLetterRecoveryCount: number | null;
};

export type SessionOutboxExtensionFields = {
  permanentAttemptCount: number;
  laneStalledSince: string | null;
  deadLetterRecoveryCount: number;
};

export function pendingOutboxWriteWhere<TIdentity extends object>(
  identity: TIdentity
): TIdentity & { status: OutboxStatus } {
  return { ...identity, status: OutboxStatus.Pending };
}

export function deadLetteredOutboxWriteWhere<TIdentity extends object>(
  identity: TIdentity
): TIdentity & { status: OutboxStatus } {
  return { ...identity, status: OutboxStatus.DeadLettered };
}

export type OutboxDeadLetterFields = {
  status: OutboxStatus;
  nextAttemptAt: null;
  lastError: string;
  updatedAt: string;
  attemptCount?: number;
};

export function outboxDeadLetterFields(input: {
  reason: string;
  nowIso: string;
  attemptCount?: number;
}): OutboxDeadLetterFields {
  const fields: OutboxDeadLetterFields = {
    status: OutboxStatus.DeadLettered,
    nextAttemptAt: null,
    lastError: input.reason,
    updatedAt: input.nowIso,
  };
  if (input.attemptCount !== undefined) {
    fields.attemptCount = input.attemptCount;
  }
  return fields;
}

export function outboxRetryFields(input: {
  attemptCount: number;
  nextAttemptAt: string;
  reason: string;
  nowIso: string;
}): {
  attemptCount: number;
  nextAttemptAt: string;
  lastError: string;
  updatedAt: string;
} {
  return {
    attemptCount: input.attemptCount,
    nextAttemptAt: input.nextAttemptAt,
    lastError: input.reason,
    updatedAt: input.nowIso,
  };
}

export function invocationOutboxRetryFields(input: {
  attemptCount: number;
  permanentAttemptCount: number;
  nextAttemptAt: string;
  reason: string;
  nowIso: string;
  laneStalledSince: string | null;
}): ReturnType<typeof outboxRetryFields> &
  Pick<
    InvocationOutboxExtensionFields,
    "permanentAttemptCount" | "laneStalledSince"
  > {
  return {
    ...outboxRetryFields(input),
    permanentAttemptCount: input.permanentAttemptCount,
    laneStalledSince: input.laneStalledSince,
  };
}

export function sessionOutboxRetryFields(input: {
  attemptCount: number;
  permanentAttemptCount?: number | null;
  nextAttemptAt: string;
  reason: string;
  nowIso: string;
  laneStalledSince: string | null;
}): ReturnType<typeof outboxRetryFields> &
  Pick<SessionOutboxExtensionFields, "laneStalledSince"> &
  Partial<Pick<SessionOutboxExtensionFields, "permanentAttemptCount">> {
  return {
    ...outboxRetryFields(input),
    ...(input.permanentAttemptCount === null ||
    input.permanentAttemptCount === undefined
      ? {}
      : { permanentAttemptCount: input.permanentAttemptCount }),
    laneStalledSince: input.laneStalledSince,
  };
}

export function invocationOutboxDeadLetterFields(input: {
  attemptCount: number;
  permanentAttemptCount: number;
  reason: string;
  nowIso: string;
}): OutboxDeadLetterFields &
  Pick<
    InvocationOutboxExtensionFields,
    "permanentAttemptCount" | "laneStalledSince"
  > {
  return {
    ...outboxDeadLetterFields({
      reason: input.reason,
      nowIso: input.nowIso,
      attemptCount: input.attemptCount,
    }),
    permanentAttemptCount: input.permanentAttemptCount,
    laneStalledSince: null,
  };
}

export function sessionOutboxDeadLetterFields(input: {
  attemptCount: number;
  permanentAttemptCount: number | null;
  deadLetterRecoveryCount: number | null;
  reason: string;
  nowIso: string;
}): OutboxDeadLetterFields &
  Partial<
    Pick<
      SessionOutboxExtensionFields,
      "permanentAttemptCount" | "deadLetterRecoveryCount"
    >
  > {
  return {
    ...outboxDeadLetterFields({
      reason: input.reason,
      nowIso: input.nowIso,
      attemptCount: input.attemptCount,
    }),
    ...(input.permanentAttemptCount === null
      ? {}
      : { permanentAttemptCount: input.permanentAttemptCount }),
    ...(input.deadLetterRecoveryCount === null
      ? {}
      : { deadLetterRecoveryCount: input.deadLetterRecoveryCount }),
  };
}

export function outboxRePendFields(nowIso: string): {
  status: OutboxStatus;
  attemptCount: number;
  nextAttemptAt: null;
  lastError: null;
  updatedAt: string;
} {
  return {
    status: OutboxStatus.Pending,
    attemptCount: 0,
    nextAttemptAt: null,
    lastError: null,
    updatedAt: nowIso,
  };
}

export function outboxPreserveCountersRePendFields(nowIso: string): {
  status: OutboxStatus;
  nextAttemptAt: null;
  lastError: null;
  updatedAt: string;
} {
  return {
    status: OutboxStatus.Pending,
    nextAttemptAt: null,
    lastError: null,
    updatedAt: nowIso,
  };
}

export const OutboxFailureOutcome = {
  Retry: "retry",
  DeadLetter: "dead_letter",
} as const;
export type OutboxFailureOutcome =
  (typeof OutboxFailureOutcome)[keyof typeof OutboxFailureOutcome];

export type OutboxFailureDecision =
  | {
      outcome: typeof OutboxFailureOutcome.Retry;
      attemptCount: number;
      nextAttemptAtMs: number;
    }
  | {
      outcome: typeof OutboxFailureOutcome.DeadLetter;
      attemptCount: number;
    };

export function decideOutboxFailure(input: {
  attemptCount: number;
  maxAttempts: number;
  permanent: boolean;
  nowMs: number;
  baseMs: number;
  maxMs: number;
}): OutboxFailureDecision {
  const attemptCount = input.attemptCount + 1;
  const budgetSpent = isSyncRetryBudgetSpent(
    {
      kind: SyncRetryBudgetKind.Attempts,
      permanent: input.permanent,
      maxAttempts: input.maxAttempts,
    },
    { attemptCount, originMs: null, nowMs: input.nowMs }
  );
  if (budgetSpent) {
    return { outcome: OutboxFailureOutcome.DeadLetter, attemptCount };
  }
  return {
    outcome: OutboxFailureOutcome.Retry,
    attemptCount,
    nextAttemptAtMs:
      input.nowMs +
      exponentialBackoffMs(attemptCount, input.baseMs, input.maxMs),
  };
}

export function outboxWithheldFields(nowIso: string): {
  status: OutboxStatus;
  attemptCount: number;
  nextAttemptAt: null;
  lastError: null;
  updatedAt: string;
} {
  return {
    status: OutboxStatus.Withheld,
    attemptCount: 0,
    nextAttemptAt: null,
    lastError: null,
    updatedAt: nowIso,
  };
}
