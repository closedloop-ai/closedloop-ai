import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";

export const TERMINAL_SHARED_STATUSES: ReadonlySet<string> = new Set([
  SESSION_STATUS.INACTIVE,
  SESSION_STATUS.ERROR,
]);

export function canonicalSharedStatus(status: string): string {
  return status.toLowerCase();
}

export function matchesStatusFilter(
  session: SyncedAgentSession,
  requestedStatus: string
): boolean {
  const { status } = resolveRequestedStatusFilter(requestedStatus);
  const { canonicalStatus, displaysAsWaiting } =
    deriveRowDisplaySignals(session);

  if (status === SESSION_STATUS.ACTIVE) {
    return canonicalStatus === SESSION_STATUS.ACTIVE;
  }
  if (status === SESSION_STATUS.INACTIVE) {
    return canonicalStatus === SESSION_STATUS.INACTIVE;
  }
  return !displaysAsWaiting && canonicalStatus === status;
}

type ResolvedStatusRequest = {
  status: string;
};

function resolveRequestedStatusFilter(
  requestedStatus: string
): ResolvedStatusRequest {
  return { status: canonicalSharedStatus(requestedStatus) };
}

type RowDisplaySignals = {
  canonicalStatus: string;
  displaysAsWaiting: boolean;
};

function deriveRowDisplaySignals(
  session: SyncedAgentSession
): RowDisplaySignals {
  const canonicalStatus = canonicalSharedStatus(session.status);
  const isAwaitingInput =
    !TERMINAL_SHARED_STATUSES.has(canonicalStatus) &&
    Boolean(session.awaitingInputSince);
  const displaysAsWaiting = isAwaitingInput && !session.endedAt;
  return { canonicalStatus, displaysAsWaiting };
}
