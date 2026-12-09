"use client";

import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { type InfiniteData, useQueryClient } from "@tanstack/react-query";
import {
  LIVE_BRIDGE_INVALIDATION_THROTTLE_MS,
  useLiveQueryBridge,
} from "../../shared/hooks/use-live-query-bridge";
import {
  agentSessionAlwaysConvergePrefixes,
  agentSessionBroadConvergePrefixes,
} from "../hooks/agent-session-cache-convergence";
import { agentSessionKeys } from "../hooks/agent-session-keys";
import { isAgentSessionEventsPagesKey } from "../hooks/use-agent-sessions";
import {
  reopenExhaustedSessionEventsWalk,
  type SessionEventsPageParam,
} from "../lib/session-events-pages";
import type { AgentSessionsChange } from "./agent-sessions-data-source";
import { useAgentSessionsDataSource } from "./provider";

export function AgentSessionsLiveBridge() {
  const dataSource = useAgentSessionsDataSource();
  const queryClient = useQueryClient();

  useLiveQueryBridge<AgentSessionsChange>({
    subscribe: dataSource.subscribe,
    getChangeId: (change) => change.sessionId,
    flush: ({ broad, ids }) => {
      for (const queryKey of agentSessionAlwaysConvergePrefixes()) {
        queryClient.invalidateQueries({ queryKey });
      }

      if (broad) {
        // refresh every open detail — and reset every walk past one, since a
        // rebuild can rewrite any page, not only the tail.
        for (const queryKey of agentSessionBroadConvergePrefixes()) {
          queryClient.invalidateQueries({ queryKey });
        }
        queryClient.resetQueries({
          queryKey: agentSessionKeys.details(),
          predicate: (query) => isAgentSessionEventsPagesKey(query.queryKey),
        });
        return;
      }

      for (const sessionId of ids) {
        queryClient.invalidateQueries({
          queryKey: agentSessionKeys.detail(dataSource.scope, sessionId),
        });

        // append leaves the first cursor — the walk's key — unchanged. Reopen
        // an exhausted walk at its last page so it stops reporting "no more"
        // over rows it never saw, without re-reading the pages before it
        // (ISS-14591). A walk with a page in flight is left alone.
        queryClient.setQueriesData<
          InfiniteData<AgentSessionEventsPage, SessionEventsPageParam>
        >(
          {
            queryKey: agentSessionKeys.eventsPagesOf(
              dataSource.scope,
              sessionId
            ),
            fetchStatus: "idle",
          },
          (data) => data && reopenExhaustedSessionEventsWalk(data)
        );
      }
    },
  });

  return null;
}

export const INVALIDATION_THROTTLE_MS = LIVE_BRIDGE_INVALIDATION_THROTTLE_MS;
