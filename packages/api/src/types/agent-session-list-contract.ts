import type { AgentSessionListItem } from "./agent-session.js";
import type { ListPage } from "./list-page-contract.js";
import type { DisplayedSessionStatus } from "./session-status.js";

export type CanonicalAgentSessionListItem = Omit<
  AgentSessionListItem,
  "status"
> & { status: DisplayedSessionStatus };

export const AgentSessionListCapability = {
  ServerPaginationV1: "server_pagination_v1",
} as const;
export type AgentSessionListCapability =
  (typeof AgentSessionListCapability)[keyof typeof AgentSessionListCapability];

export type AgentSessionListPageInfo = {
  capability: typeof AgentSessionListCapability.ServerPaginationV1;
  limit: number;
  offset: number;
};

export type AgentSessionKeysetListPage =
  ListPage<CanonicalAgentSessionListItem> & {
    componentScope?: string;
  };
