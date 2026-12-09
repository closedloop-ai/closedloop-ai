import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import { parseSessionDate } from "./session-instant.js";

export function servedSessionActivityAt(
  session: Pick<SyncedAgentSession, "lastActivityAt" | "startedAt">
): Date {
  return parseSessionDate(servedSessionActivityRawAt(session));
}

function servedSessionActivityRawAt(
  session: Pick<SyncedAgentSession, "lastActivityAt" | "startedAt">
): string {
  return session.lastActivityAt ?? session.startedAt;
}
