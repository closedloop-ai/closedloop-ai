import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import type { NormalizedSession } from "../collectors/types.js";
import { deriveEndedOnUnrecoveredError } from "../collectors/types.js";
import { DESKTOP_AGENT_STATUS } from "./db-constants.js";

export function resolveImportedEndsWithError(
  session: Pick<
    NormalizedSession,
    "apiErrors" | "endedOnUnrecoveredError" | "messages"
  >
): boolean {
  return (
    session.endedOnUnrecoveredError ?? deriveEndedOnUnrecoveredError(session)
  );
}

export function resolveImportedSessionStatus(
  session: Pick<
    NormalizedSession,
    "apiErrors" | "endedOnUnrecoveredError" | "messages"
  >,
  recentlyActive: boolean
): SessionStatus {
  if (recentlyActive) {
    return SESSION_STATUS.ACTIVE;
  }
  return resolveImportedEndsWithError(session)
    ? SESSION_STATUS.ERROR
    : SESSION_STATUS.INACTIVE;
}

export function importedMainAgentStatus(
  sessionStatus: SessionStatus
): (typeof DESKTOP_AGENT_STATUS)[keyof typeof DESKTOP_AGENT_STATUS] {
  if (sessionStatus === SESSION_STATUS.ERROR) {
    return DESKTOP_AGENT_STATUS.ERROR;
  }
  if (sessionStatus === SESSION_STATUS.INACTIVE) {
    return DESKTOP_AGENT_STATUS.COMPLETED;
  }
  return DESKTOP_AGENT_STATUS.WAITING;
}
