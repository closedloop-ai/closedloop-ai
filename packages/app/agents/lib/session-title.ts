import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";

export function sessionTitle(
  session: Pick<AgentSessionDetail, "externalSessionId" | "name">
): string {
  return session.name ?? session.externalSessionId;
}
