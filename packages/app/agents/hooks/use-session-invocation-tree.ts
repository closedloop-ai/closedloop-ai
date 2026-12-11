"use client";

import type { AgentComponentInvocationReadRow } from "@repo/api/src/types/agent-component-invocation";
import type {
  AgentComponentInvocationSessionTreeBound,
  AgentComponentInvocationSessionTreePage,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import {
  AGENT_COMPONENT_INVOCATION_SESSION_TREE_MAX_PAGES,
  agentComponentInvocationSessionTreeBound,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import { useQuery } from "@tanstack/react-query";
import {
  AgentSessionCapability,
  agentSessionSourceSupports,
} from "../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSource } from "../data-source/provider";
import { agentSessionKeys } from "./agent-session-keys";

export type SessionInvocationTree = {
  items: AgentComponentInvocationReadRow[];
  total: number;
  bound: AgentComponentInvocationSessionTreeBound;
};

export type SessionInvocationTreeResult = {
  data: SessionInvocationTree | undefined;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  isUnsupported: boolean;
};

type TreeReader = (request: {
  sessionId: string;
  cursor?: string;
}) => Promise<AgentComponentInvocationSessionTreePage>;

export function useSessionInvocationTree(
  sessionId: string
): SessionInvocationTreeResult {
  const dataSource = useAgentSessionsDataSource();
  const supported = agentSessionSourceSupports(
    dataSource,
    sessionId,
    AgentSessionCapability.SessionInvocationTree
  );
  const read = supported
    ? dataSource.sessionInvocationTree?.bind(dataSource)
    : undefined;
  const query = useQuery<SessionInvocationTree, Error>({
    queryKey: agentSessionKeys.invocationTree(dataSource.scope, sessionId),
    queryFn: () => {
      if (!read) {
        throw new Error("Session invocation tree is not served here.");
      }
      return walkSessionInvocationTree(read, sessionId);
    },
    enabled: Boolean(sessionId) && read !== undefined,
    throwOnError: false,
  });
  return {
    data: query.data,
    isLoading: read !== undefined && query.isPending,
    isError: query.isError,
    error: query.error ?? null,
    isUnsupported: read === undefined,
  };
}

export async function walkSessionInvocationTree(
  read: TreeReader,
  sessionId: string,
  maxPages: number = AGENT_COMPONENT_INVOCATION_SESSION_TREE_MAX_PAGES
): Promise<SessionInvocationTree> {
  const items: AgentComponentInvocationReadRow[] = [];
  let cursor: string | undefined;
  let total = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await read({
      sessionId,
      ...(cursor === undefined ? {} : { cursor }),
    });
    items.push(...result.items);
    total = result.total;
    if (result.nextCursor === undefined) {
      return {
        items,
        total,
        bound: agentComponentInvocationSessionTreeBound(
          total,
          items.length,
          maxPages
        ),
      };
    }
    cursor = result.nextCursor;
  }
  return {
    items,
    total,
    bound: agentComponentInvocationSessionTreeBound(
      total,
      items.length,
      maxPages
    ),
  };
}
