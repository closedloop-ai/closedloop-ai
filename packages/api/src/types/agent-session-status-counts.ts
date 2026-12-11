import {
  type DisplayedSessionStatus,
  SESSION_STATUS,
  type SessionStatus,
} from "./session-status.ts";

export type AgentSessionStatusCountsResponse = {
  countsByStatus: AgentSessionStatusCounts;
  total: number;
};

export type AgentSessionStatusCounts = Record<DisplayedSessionStatus, number>;

export const AGENT_SESSION_COUNTED_STATUSES: readonly SessionStatus[] =
  Object.values(SESSION_STATUS);
