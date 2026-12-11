import { ERROR_EVENT_PATTERN } from "@repo/api/src/agent-session-events";
import {
  AGENT_FAILED_STATUS_PATTERN as FAILED_STATUS_PATTERN,
  AGENT_SUCCESS_STATUS_PATTERN as SUCCESS_STATUS_PATTERN,
} from "@repo/api/src/agent-session-status";
import type {
  SharedAgentSessionAgentTypeBreakdown,
  SharedAgentSessionAnalytics,
  SharedAgentSessionRepositoryBreakdown,
  SharedAgentSessionToolBreakdown,
} from "../../shared/shared-agent-sessions-contract.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import { parseSessionDate } from "./session-instant.js";
import { sessionRepositoryName } from "./session-repository-facet.js";
import { sumTokenUsage } from "./session-usage-totals.js";

export type AnalyticsFold = {
  toolGroups: Map<string, ToolBreakdownGroup>;
  agentTypeGroups: Map<string, AgentTypeBreakdownGroup>;
  repositoryGroups: Map<string, SharedAgentSessionRepositoryBreakdown>;
};

export function createAnalyticsFold(): AnalyticsFold {
  return {
    toolGroups: new Map(),
    agentTypeGroups: new Map(),
    repositoryGroups: new Map(),
  };
}

export function addSessionToAnalyticsFold(
  fold: AnalyticsFold,
  session: SyncedAgentSession
): void {
  const repositoryGroup = accumulateRepositoryTotals(
    fold.repositoryGroups,
    session
  );
  accumulateSessionEvents(session, fold.toolGroups, repositoryGroup);
  accumulateSessionAgents(session, fold.agentTypeGroups);
}

export function finishAnalyticsFold(
  fold: AnalyticsFold
): SharedAgentSessionAnalytics {
  return {
    viewerScope: "self",
    byTool: [...fold.toolGroups.values()],
    byAgentType: [...fold.agentTypeGroups.values()].map(
      stripAgentTypeDurationFields
    ),
    byRepository: [...fold.repositoryGroups.values()],
    byProject: [],
  };
}

export function buildAnalytics(
  sessions: readonly SyncedAgentSession[]
): SharedAgentSessionAnalytics {
  const fold = createAnalyticsFold();
  for (const session of sessions) {
    addSessionToAnalyticsFold(fold, session);
  }
  return finishAnalyticsFold(fold);
}

type ToolBreakdownGroup = SharedAgentSessionToolBreakdown;

type AgentTypeBreakdownGroup = SharedAgentSessionAgentTypeBreakdown & {
  durationTotalMs: number;
  durationCount: number;
};

function accumulateRepositoryTotals(
  repositoryGroups: Map<string, SharedAgentSessionRepositoryBreakdown>,
  session: SyncedAgentSession
): SharedAgentSessionRepositoryBreakdown | null {
  const repositoryFullName = sessionRepositoryName(session);
  if (repositoryFullName === null) {
    return null;
  }
  const totals = sumTokenUsage(session);
  const group = repositoryGroups.get(repositoryFullName) ?? {
    repositoryFullName,
    sessionCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCost: 0,
    errorCount: 0,
  };
  group.sessionCount += 1;
  group.inputTokens += totals.inputTokens;
  group.outputTokens += totals.outputTokens;
  group.estimatedCost += totals.estimatedCost;
  repositoryGroups.set(repositoryFullName, group);
  return group;
}

function accumulateSessionEvents(
  session: SyncedAgentSession,
  toolGroups: Map<string, ToolBreakdownGroup>,
  repositoryGroup: SharedAgentSessionRepositoryBreakdown | null
): void {
  const countedTools = new Set<string>();
  for (const event of session.events) {
    const isError = ERROR_EVENT_PATTERN.test(event.eventType);
    if (isError && repositoryGroup) {
      repositoryGroup.errorCount += 1;
    }
    if (!event.toolName) {
      continue;
    }
    const group = toolGroups.get(event.toolName) ?? {
      toolName: event.toolName,
      invocationCount: 0,
      errorCount: 0,
      sessionCount: 0,
    };
    group.invocationCount += 1;
    if (isError) {
      group.errorCount += 1;
    }
    if (!countedTools.has(event.toolName)) {
      countedTools.add(event.toolName);
      group.sessionCount += 1;
    }
    toolGroups.set(event.toolName, group);
  }
}

function accumulateSessionAgents(
  session: SyncedAgentSession,
  agentTypeGroups: Map<string, AgentTypeBreakdownGroup>
): void {
  for (const agent of session.agents) {
    const agentType = agent.subagentType ?? agent.type ?? "unknown";
    const group = agentTypeGroups.get(agentType) ?? {
      agentType,
      count: 0,
      successCount: 0,
      failedCount: 0,
      avgDurationMs: null,
      durationTotalMs: 0,
      durationCount: 0,
    };
    group.count += 1;
    if (SUCCESS_STATUS_PATTERN.test(agent.status)) {
      group.successCount += 1;
    }
    if (FAILED_STATUS_PATTERN.test(agent.status)) {
      group.failedCount += 1;
    }
    const durationMs = durationBetween(agent.startedAt, agent.endedAt);
    if (durationMs !== null) {
      group.durationTotalMs += durationMs;
      group.durationCount += 1;
      group.avgDurationMs = group.durationTotalMs / group.durationCount;
    }
    agentTypeGroups.set(agentType, group);
  }
}

function stripAgentTypeDurationFields(
  group: AgentTypeBreakdownGroup
): SharedAgentSessionAgentTypeBreakdown {
  const {
    durationCount: _durationCount,
    durationTotalMs: _durationTotalMs,
    ...rest
  } = group;
  return rest;
}

function durationBetween(
  startedAt: string | null | undefined,
  endedAt: string | null | undefined
): number | null {
  if (!(startedAt && endedAt)) {
    return null;
  }
  const start = parseSessionDate(startedAt);
  const end = parseSessionDate(endedAt);
  const durationMs = end.getTime() - start.getTime();
  return Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}
