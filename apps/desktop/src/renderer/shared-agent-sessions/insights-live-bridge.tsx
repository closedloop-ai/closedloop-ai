import type { AgentSessionsChange } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { useAgentSessionsDataSource } from "@repo/app/agents/data-source/provider";
import { insightsKeys } from "@repo/app/insights/hooks/use-insights";
import {
  LIVE_BRIDGE_INSIGHTS_INVALIDATION_THROTTLE_MS,
  useLiveQueryBridge,
} from "@repo/app/shared/hooks/use-live-query-bridge";
import { useQueryClient } from "@tanstack/react-query";
import {
  isImportSettled,
  useSessionsImportProgress,
} from "../components/sessions/sessions-summary-cards-state";

export function InsightsLiveBridge() {
  const dataSource = useAgentSessionsDataSource();
  const queryClient = useQueryClient();
  const ingestProgress = useSessionsImportProgress(true);
  const importUnsettled =
    ingestProgress !== null && !isImportSettled(ingestProgress);

  useLiveQueryBridge<AgentSessionsChange>({
    subscribe: dataSource.subscribe,
    getChangeId: () => undefined,
    paused: importUnsettled,
    throttleMs: LIVE_BRIDGE_INSIGHTS_INVALIDATION_THROTTLE_MS,
    flush: () => {
      queryClient
        .invalidateQueries({ queryKey: insightsKeys.all })
        .catch(() => undefined);
    },
  });

  return null;
}
