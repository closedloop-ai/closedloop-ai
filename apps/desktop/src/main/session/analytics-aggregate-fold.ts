import type { SharedAgentSessionAnalytics } from "../../shared/shared-agent-sessions-contract.js";
import type { AgentSessionAnalyticsAggregate } from "../agent-sync/agent-session-read-model.js";

export function foldAnalyticsAggregate(
  aggregate: AgentSessionAnalyticsAggregate
): SharedAgentSessionAnalytics {
  return {
    viewerScope: "self",
    byTool: aggregate.byTool.map((group) => ({
      toolName: group.toolName,
      invocationCount: group.invocationCount,
      errorCount: group.errorCount,
      sessionCount: group.sessionCount,
    })),
    byAgentType: aggregate.byAgentType.map((group) => ({
      agentType: group.agentType,
      count: group.count,
      successCount: group.successCount,
      failedCount: group.failedCount,
      avgDurationMs:
        group.durationCount > 0
          ? group.durationTotalMs / group.durationCount
          : null,
    })),
    byRepository: aggregate.byRepository.map((group) => ({
      repositoryFullName: group.repositoryFullName,
      sessionCount: group.sessionCount,
      inputTokens: group.inputTokens,
      outputTokens: group.outputTokens,
      estimatedCost: group.estimatedCost,
      errorCount: group.errorCount,
    })),
    byProject: [],
  };
}
