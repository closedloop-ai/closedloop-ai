import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";

export function indexSessionsById(
  sessions: readonly SyncedAgentSession[]
): Map<string, SyncedAgentSession> {
  return new Map(
    sessions.map((session) => [session.externalSessionId, session])
  );
}
