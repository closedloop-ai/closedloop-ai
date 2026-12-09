import type { AgentComponent } from "@repo/api/src/types/agent-component";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { SessionRowResolutionOptions } from "@repo/app/agents/lib/session-table-row";
import { sessionsFor } from "./detail-data";

export type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";

export function adaptAgentComponentSessions(
  component: AgentComponent,
  sessions: readonly AgentSessionListItem[],
  rowOptions: SessionRowResolutionOptions = {}
): SessionTableRow[] {
  return sessionsFor(component, sessions, rowOptions);
}

export type SessionHrefTarget = {
  id: string;
};
