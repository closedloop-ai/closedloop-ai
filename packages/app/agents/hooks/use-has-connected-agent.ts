"use client";

import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export const hasConnectedAgentKeys = {
  all: ["agent-sessions", "has-connected-agent"] as const,
};

type HasConnectedAgentResponse = { hasConnectedAgent: boolean };

export function useHasConnectedAgent(
  options?: Omit<UseQueryOptions<boolean>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: hasConnectedAgentKeys.all,
    queryFn: async () => {
      const result = await apiClient.get<HasConnectedAgentResponse>(
        "/compute-targets/has-connected-agent"
      );
      return result.hasConnectedAgent;
    },
    ...options,
  });
}
