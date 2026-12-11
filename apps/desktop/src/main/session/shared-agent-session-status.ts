import {
  type DisplayedSessionStatus,
  resolveDisplayedSessionStatus,
} from "@repo/api/src/types/session-status";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import { canonicalSharedStatus } from "./session-status-filter-match.js";

export function projectDisplayedSharedStatus(
  session: SyncedAgentSession,
  now?: Date
): DisplayedSessionStatus {
  const canonical = canonicalSharedStatus(session.status);
  return resolveDisplayedSessionStatus({
    status: canonical,
    now,
  });
}

export function servedSharedSessionStatus(
  session: SyncedAgentSession,
  now?: Date
): DisplayedSessionStatus {
  return projectDisplayedSharedStatus(session, now);
}

export function resolveDisplayedSharedSessionStatus(
  session: SyncedAgentSession,
  now?: Date
): DisplayedSessionStatus {
  return servedSharedSessionStatus(session, now);
}
