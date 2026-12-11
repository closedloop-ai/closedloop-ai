"use client";

import type { AgentComponentVersionUsageResponse } from "@repo/api/src/types/agent-component-version-usage";
import { useQuery } from "@tanstack/react-query";
import { useAgentComponentsDataSource } from "../data-source/provider";
import {
  type AgentComponentsQueryIdentity,
  agentComponentKeys,
} from "./use-agent-components";

export function useAgentComponentVersionUsage(
  slug: string,
  versionHashes: readonly string[],
  identity?: AgentComponentsQueryIdentity
) {
  const dataSource = useAgentComponentsDataSource();
  const versionUsage = dataSource.versionUsage;
  const supported = typeof versionUsage === "function";

  const query = useQuery<AgentComponentVersionUsageResponse, Error>({
    queryKey: agentComponentKeys.versionUsage(
      dataSource.scope,
      slug,
      versionHashes,
      identity
    ),
    queryFn: () => {
      if (!versionUsage) {
        return Promise.reject(
          new Error("This data source cannot scope usage by version.")
        );
      }
      return versionUsage(slug, versionHashes);
    },
    enabled: supported && Boolean(slug) && versionHashes.length > 0,
    throwOnError: false,
  });

  return { ...query, supported };
}
