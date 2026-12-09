import type {
  DesktopAgentSessionsPayload,
  SyncedAgentSession,
} from "@repo/api/src/types/agent-session";

export function withoutAttributionEvidence(
  payload: DesktopAgentSessionsPayload
): DesktopAgentSessionsPayload {
  return { ...payload, sessions: payload.sessions.map(sessionWithout) };
}

function sessionWithout(session: SyncedAgentSession): SyncedAgentSession {
  const {
    operationEvidence: _operationEvidence,
    operationEvidenceContinuation: _laterPage,
    ...rest
  } = session;
  return rest;
}
