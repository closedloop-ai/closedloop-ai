"use client";

import type { AgentComponentsChange } from "@repo/api/src/types/agent-component";
import { useQueryClient } from "@tanstack/react-query";
import {
  LIVE_BRIDGE_INVALIDATION_THROTTLE_MS,
  useLiveQueryBridge,
} from "../../shared/hooks/use-live-query-bridge";
import { agentComponentKeys } from "../hooks/use-agent-components";
import { useAgentComponentsDataSource } from "./provider";

export function AgentComponentsLiveBridge() {
  const dataSource = useAgentComponentsDataSource();
  const queryClient = useQueryClient();

  useLiveQueryBridge<AgentComponentsChange>({
    subscribe: dataSource.subscribe,
    getChangeId: (change) => change.componentId,
    flush: ({ broad, ids }) => {
      queryClient.invalidateQueries({ queryKey: agentComponentKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: agentComponentKeys.pageDatas(),
      });

      if (broad) {
        queryClient.invalidateQueries({
          queryKey: agentComponentKeys.details(),
        });
        return;
      }
      for (const componentId of ids) {
        queryClient.invalidateQueries({
          queryKey: agentComponentKeys.detail(dataSource.scope, componentId),
        });
      }
    },
  });

  return null;
}

export const COMPONENTS_INVALIDATION_THROTTLE_MS =
  LIVE_BRIDGE_INVALIDATION_THROTTLE_MS;
