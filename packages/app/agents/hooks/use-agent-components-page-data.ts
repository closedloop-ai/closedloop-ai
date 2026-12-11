"use client";

import type {
  AgentComponentPageDataRequest,
  AgentComponentPageDataResult,
} from "@repo/api/src/utils/agent-component-page-data";
import { useQuery } from "@tanstack/react-query";
import { useAgentComponentsDataSource } from "../data-source/provider";
import {
  type AgentComponentsQueryIdentity,
  agentComponentKeys,
} from "./use-agent-components";

export function useAgentComponentsPageData(
  request: AgentComponentPageDataRequest,
  options?: { enabled?: boolean },
  identity?: AgentComponentsQueryIdentity
) {
  const dataSource = useAgentComponentsDataSource();
  const readPageData = dataSource.pageData;

  return useQuery<AgentComponentPageDataResult>({
    queryKey: agentComponentKeys.pageData(dataSource.scope, request, identity),
    queryFn: (context) => {
      if (!readPageData) {
        return Promise.reject(
          new Error("This data source does not support page-data reads.")
        );
      }
      return readPageData(
        request,
        dataSource.cancelsInFlightReads === false
          ? undefined
          : { signal: context.signal }
      );
    },
    enabled: readPageData !== undefined && (options?.enabled ?? true),
  });
}
