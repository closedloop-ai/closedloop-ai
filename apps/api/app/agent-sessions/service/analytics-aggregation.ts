import { ERROR_EVENT_PATTERN } from "@repo/api/src/agent-session-events";
import {
  AGENT_FAILED_STATUS_PATTERN,
  AGENT_SUCCESS_STATUS_PATTERN,
} from "@repo/api/src/agent-session-status";
import type { SyncedAgentSessionAgent } from "@repo/api/src/types/agent-session";
import type {
  AgentSessionAgentRosterIncompleteness,
  AgentSessionAgentTypeBreakdown,
  AgentSessionProjectBreakdown,
  AgentSessionRepositoryBreakdown,
  AgentSessionToolBreakdown,
} from "@repo/api/src/types/agent-session-usage-breakdown";
import { withDb } from "@repo/database";
import { toNumber } from "@/lib/prisma-number";
import {
  type JsonArrayIncompleteness,
  mergeJsonArrayIncompleteness,
} from "./coercion";
import type {
  AnalyticsProjectSummaryRecord,
  AnalyticsSessionRecord,
} from "./records";
import type { SessionSummaryCohort } from "./session-summary-cohort";
import {
  readSessionSummaryGroups,
  SessionSummaryGroupColumn,
} from "./session-summary-sql";
import { toSyncedAgentRoster, toUnreadableAgents } from "./synced-payload";
import { buildUsageByRepository } from "./usage-facet-projections";

export function aggregateFullArtifactSessionUsageByModel(input: {
  organizationId: string;
  sessionArtifactIds: string[];
}) {
  return withDb((db) =>
    Promise.all([
      db.sessionDetail.aggregate({
        where: {
          artifactId: { in: input.sessionArtifactIds },
          artifact: { organizationId: input.organizationId },
        },
        _count: { _all: true },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          cacheReadTokens: true,
          cacheWriteTokens: true,
          estimatedCost: true,
        },
      }),
      db.agentSessionTokenUsage.groupBy({
        by: ["model"],
        where: {
          agentSessionId: { in: input.sessionArtifactIds },
          session: { artifact: { organizationId: input.organizationId } },
        },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          cacheReadTokens: true,
          cacheWriteTokens: true,
          estimatedCost: true,
        },
      }),
    ])
  );
}

export function aggregateByTool(
  sessions: AnalyticsSessionRecord[]
): AgentSessionToolBreakdown[] {
  const map = new Map<
    string,
    { invocationCount: number; errorCount: number; sessionIds: Set<string> }
  >();

  for (const session of sessions) {
    for (const event of session.events) {
      if (!event.toolName) {
        continue;
      }
      const existing = map.get(event.toolName);
      const isError = ERROR_EVENT_PATTERN.test(event.eventType);
      if (existing) {
        existing.invocationCount += 1;
        if (isError) {
          existing.errorCount += 1;
        }
        existing.sessionIds.add(session.artifactId);
      } else {
        map.set(event.toolName, {
          invocationCount: 1,
          errorCount: isError ? 1 : 0,
          sessionIds: new Set([session.artifactId]),
        });
      }
    }
  }

  return [...map.entries()]
    .map(([toolName, data]) => ({
      toolName,
      invocationCount: data.invocationCount,
      errorCount: data.errorCount,
      sessionCount: data.sessionIds.size,
    }))
    .sort((left, right) => right.invocationCount - left.invocationCount);
}

type AgentTypeAccumulator = {
  count: number;
  successCount: number;
  failedCount: number;
  durations: number[];
};

function accumulateAgentType(
  map: Map<string, AgentTypeAccumulator>,
  agent: SyncedAgentSessionAgent
): void {
  const key = agent.subagentType ?? agent.type ?? "unknown";
  const isSuccess = AGENT_SUCCESS_STATUS_PATTERN.test(agent.status);
  const isFailed = AGENT_FAILED_STATUS_PATTERN.test(agent.status);
  const duration = computeAgentDuration(agent.startedAt, agent.endedAt);

  const existing = map.get(key);
  if (existing) {
    existing.count += 1;
    existing.successCount += isSuccess ? 1 : 0;
    existing.failedCount += isFailed ? 1 : 0;
    if (duration !== null) {
      existing.durations.push(duration);
    }
  } else {
    map.set(key, {
      count: 1,
      successCount: isSuccess ? 1 : 0,
      failedCount: isFailed ? 1 : 0,
      durations: duration === null ? [] : [duration],
    });
  }
}

export function aggregateByAgentType(sessions: AnalyticsSessionRecord[]): {
  byAgentType: AgentSessionAgentTypeBreakdown[];
  integrity: { agentRosterIncomplete?: AgentSessionAgentRosterIncompleteness };
} {
  const map = new Map<string, AgentTypeAccumulator>();
  let affectedSessions = 0;
  let incomplete: JsonArrayIncompleteness | undefined;

  for (const session of sessions) {
    const roster = toSyncedAgentRoster(session.agents);
    for (const agent of roster.agents) {
      accumulateAgentType(map, agent);
    }
    if (roster.incomplete === undefined) {
      continue;
    }
    affectedSessions += 1;
    incomplete = mergeJsonArrayIncompleteness(incomplete, roster.incomplete);
  }

  const byAgentType = [...map.entries()]
    .map(([agentType, data]) => ({
      agentType,
      count: data.count,
      successCount: data.successCount,
      failedCount: data.failedCount,
      avgDurationMs:
        data.durations.length > 0
          ? Math.round(
              data.durations.reduce((sum, d) => sum + d, 0) /
                data.durations.length
            )
          : null,
    }))
    .sort((left, right) => right.count - left.count);

  return {
    byAgentType,
    integrity:
      incomplete === undefined
        ? {}
        : {
            agentRosterIncomplete: {
              unreadableAgents: toUnreadableAgents(incomplete),
              affectedSessions,
            },
          },
  };
}

export function aggregateByProject(
  sessions: AnalyticsSessionRecord[],
  projectsByArtifactId: Map<string, AnalyticsProjectSummaryRecord>
): AgentSessionProjectBreakdown[] {
  const map = new Map<
    string,
    {
      projectName: string;
      projectSlug: string | null;
      sessionCount: number;
      inputTokens: number;
      outputTokens: number;
      estimatedCost: number;
    }
  >();

  for (const session of sessions) {
    const project = projectsByArtifactId.get(session.artifactId);
    if (!project) {
      continue;
    }
    const existing = map.get(project.id);
    const cost = toNumber(session.estimatedCost);
    if (existing) {
      existing.sessionCount += 1;
      existing.inputTokens += toNumber(session.inputTokens);
      existing.outputTokens += toNumber(session.outputTokens);
      existing.estimatedCost += cost;
    } else {
      map.set(project.id, {
        projectName: project.name,
        projectSlug: project.slug,
        sessionCount: 1,
        inputTokens: toNumber(session.inputTokens),
        outputTokens: toNumber(session.outputTokens),
        estimatedCost: cost,
      });
    }
  }

  return [...map.entries()]
    .map(([projectId, data]) => ({
      projectId,
      ...data,
    }))
    .sort((left, right) => right.sessionCount - left.sessionCount);
}

export async function fetchAnalyticsRepositoryBreakdown(
  cohort: SessionSummaryCohort
): Promise<AgentSessionRepositoryBreakdown[]> {
  const groups = await readSessionSummaryGroups(
    cohort,
    SessionSummaryGroupColumn.Repository
  );
  return buildUsageByRepository(
    groups.flatMap(({ key, ...group }) =>
      key ? [{ repositoryFullName: key, ...group }] : []
    )
  );
}

function computeAgentDuration(
  startedAt: string | null | undefined,
  endedAt: string | null | undefined
): number | null {
  if (!(startedAt && endedAt)) {
    return null;
  }
  const start = new Date(startedAt).getTime();
  const end = new Date(endedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return null;
  }
  const duration = end - start;
  return duration >= 0 ? duration : null;
}
