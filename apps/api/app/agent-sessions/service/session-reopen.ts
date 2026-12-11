import {
  LEGACY_WAITING_WIRE_STATUS,
  normalizeSessionStatus,
  SESSION_STATUS,
  type SessionStatus,
  TERMINAL_SESSION_STATUSES,
} from "@repo/api/src/types/session-status";
import type { AgentSessionUpsertTx } from "./records";

export type ReopenInput = {
  persistedStatus: SessionStatus | null;
  incomingStatus: string;
  maxEventCreatedAt: Date | null;
  persistedSessionEndedAt: Date | null;
};

export type ReopenAction = {
  artifactId: string;
  incomingStatus: string;
  incomingAwaitingInputSince: Date | null;
};

export function shouldReopenSession(input: ReopenInput): boolean {
  if (input.persistedStatus == null) {
    return false;
  }
  if (!TERMINAL_SESSION_STATUSES.has(input.persistedStatus)) {
    return false;
  }
  if (
    input.incomingStatus !== SESSION_STATUS.ACTIVE &&
    input.incomingStatus !== LEGACY_WAITING_WIRE_STATUS
  ) {
    return false;
  }
  if (
    input.maxEventCreatedAt == null ||
    input.persistedSessionEndedAt == null
  ) {
    return false;
  }
  return input.maxEventCreatedAt > input.persistedSessionEndedAt;
}

export async function maybeReopenTerminalSession(
  tx: AgentSessionUpsertTx,
  input: ReopenInput,
  action: ReopenAction
): Promise<void> {
  if (!shouldReopenSession(input)) {
    return;
  }
  await tx.artifact.update({
    where: { id: action.artifactId },
    data: { status: normalizeSessionStatus(action.incomingStatus) },
    select: { id: true },
  });
  await tx.sessionDetail.update({
    where: { artifactId: action.artifactId },
    data: {
      sessionEndedAt: null,
      endsWithError: null,
      awaitingInputSince: resolveReopenAwaitingInputSince(input, action),
    },
    select: { artifactId: true },
  });
}

function resolveReopenAwaitingInputSince(
  input: ReopenInput,
  action: ReopenAction
): Date | null {
  if (action.incomingAwaitingInputSince) {
    return action.incomingAwaitingInputSince;
  }
  if (action.incomingStatus !== LEGACY_WAITING_WIRE_STATUS) {
    return null;
  }
  return input.maxEventCreatedAt;
}
