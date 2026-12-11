"use client";

import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { useQuery } from "@tanstack/react-query";
import { useAgentComponentsDataSource } from "../data-source/provider";
import {
  type AgentComponentsQueryIdentity,
  agentComponentKeys,
} from "./use-agent-components";

export function useAgentComponentDetail(
  slug: string,
  identity?: AgentComponentsQueryIdentity
) {
  const dataSource = useAgentComponentsDataSource();

  return useQuery<AgentComponentDetail, Error>({
    queryKey: agentComponentKeys.detail(dataSource.scope, slug, identity),
    queryFn: () => dataSource.detail(slug),
    enabled: Boolean(slug),
    throwOnError: false,
  });
}
