import {
  AgentSessionListCapability,
  type AgentSessionListPageInfo,
} from "@repo/api/src/types/agent-session-list-contract";
import type { SanitizedQuery } from "./shared-agent-sessions-query.js";

type PagedQuery = Pick<SanitizedQuery, "limit" | "offset">;

export function sessionListPageEcho(
  query: PagedQuery
): AgentSessionListPageInfo {
  return {
    capability: AgentSessionListCapability.ServerPaginationV1,
    limit: query.limit,
    offset: query.offset,
  };
}
