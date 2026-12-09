import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import type { AgentSessionQueryFilters } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { agentSessionKeys } from "@repo/app/agents/hooks/agent-session-keys";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";

export function useLocalAgentSessionUsage(
  filters: AgentSessionQueryFilters,
  options: { enabled: boolean; refetchInterval?: number | false }
): UseQueryResult<AgentSessionUsageSummary> {
  return useQuery({
    queryKey: agentSessionKeys.usage("local", filters),
    queryFn: () => {
      const usage = window.desktopApi?.agentSessionsApi?.usage;
      if (!usage) {
        return Promise.reject(new Error("Local sessions usage unavailable."));
      }
      return usage(filters);
    },
    enabled: options.enabled,
    refetchInterval: options.refetchInterval ?? false,
    refetchIntervalInBackground: options.refetchInterval !== undefined,
  });
}
