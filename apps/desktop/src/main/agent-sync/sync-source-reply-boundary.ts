import { z } from "zod";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { reportRejectedDbHostReply } from "../telemetry/db-host-reply-rejection.js";
import { DbHostRejectedReplyOp } from "../telemetry/telemetry-protocol.js";
import type {
  LocallyOversizedSessionRow,
  SessionOutboxEngineState,
} from "./agent-session-sync-source.js";

export const SESSION_OUTBOX_ENGINE_STATE_SHAPE = {
  id: z.string(),
  status: z.enum(Object.values(OutboxStatus)).optional(),
  attemptCount: z.int().nonnegative(),
  permanentAttemptCount: z.int().nonnegative().default(0),
  deadLetterRecoveryCount: z.int().nonnegative().default(0),
  ackOmittedCycleCount: z.int().nonnegative().default(0),
  nextAttemptAt: z.string().nullable(),
  lastError: z.string().nullable(),
  laneStalledSince: z.string().nullable(),
} satisfies Record<keyof SessionOutboxEngineState, z.ZodTypeAny>;

const sessionOutboxEngineStateBoundarySchema = z.array(
  z.looseObject(SESSION_OUTBOX_ENGINE_STATE_SHAPE)
);

const sessionPresenceIdsBoundarySchema = z.array(z.string());

export function readSessionPresenceIds(
  value: unknown
): readonly string[] | undefined {
  const parsed = sessionPresenceIdsBoundarySchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  reportRejectedDbHostReply({
    op: DbHostRejectedReplyOp.FindExistingSessionIds,
  });
  return undefined;
}

export function readPendingSessionOutboxEngineState(
  value: unknown
): SessionOutboxEngineState[] | undefined {
  const parsed = sessionOutboxEngineStateBoundarySchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  reportRejectedDbHostReply({
    op: DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState,
  });
  return undefined;
}

const pendingOutboxIdsBoundarySchema = z.array(z.string());

export const LOCALLY_OVERSIZED_SESSION_ROW_SHAPE = {
  id: z.string(),
  payloadBytes: z.int().nonnegative(),
} satisfies Record<keyof LocallyOversizedSessionRow, z.ZodTypeAny>;

const locallyOversizedSessionsBoundarySchema = z.array(
  z.looseObject(LOCALLY_OVERSIZED_SESSION_ROW_SHAPE)
);

const deadLetterReEnqueueBoundarySchema = z.boolean();

export function readPendingOutboxIds(value: unknown): string[] | undefined {
  const parsed = pendingOutboxIdsBoundarySchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  reportRejectedDbHostReply({
    op: DbHostRejectedReplyOp.LoadPendingOutboxIds,
  });
  return undefined;
}

export function readDeadLetterReEnqueueConfirmation(value: unknown): boolean {
  const parsed = deadLetterReEnqueueBoundarySchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  reportRejectedDbHostReply({
    op: DbHostRejectedReplyOp.ReEnqueueRecoveredDeadLetter,
  });
  return false;
}

export function readLocallyOversizedSessions(
  value: unknown,
  maxBytes: number
): LocallyOversizedSessionRow[] {
  const parsed = locallyOversizedSessionsBoundarySchema.safeParse(value);
  if (
    parsed.success &&
    parsed.data.every((row) => row.payloadBytes > maxBytes)
  ) {
    return parsed.data;
  }
  reportRejectedDbHostReply({
    op: DbHostRejectedReplyOp.FindLocallyOversizedSessions,
  });
  return [];
}
