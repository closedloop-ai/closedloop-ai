import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import {
  locPerDollarFromLines,
  locPerDollarNumeratorLines,
  resolveLocPerDollar,
} from "@repo/api/src/utils/loc-per-dollar";
import {
  CostAvailability,
  deriveCostAvailability,
  formatCostLabel,
  getCostTooltip,
} from "@repo/app/agents/lib/cost-availability";
import { resolveSessionDetailDurationWindow } from "@repo/app/agents/lib/session-detail-duration-window";
import { resolveSessionRepositoryLabel } from "@repo/app/agents/lib/session-repository-label";
import {
  formatCost,
  formatLocPerDollar,
  formatNumber,
  formatTokenCount,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { resolveSessionWallClockLabel } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { buildSessionAgents } from "./agent-tree-utils";
import { safeFormatDateTime } from "./session-datetime-format";
import {
  resolveDurationCaption,
  resolveEndedMetadataValue,
} from "./session-detail-captions";
import { buildEventData } from "./session-event-groups";
import {
  buildOverviewStats,
  buildToolInvocations,
} from "./session-overview-stats";

export type AgentSessionDetailContent = ReturnType<
  typeof buildSessionDetailContent
>;

export type SessionDetailContentOptions = {
  nowMs?: number;
};

export function buildSessionDetailContent(
  session: AgentSessionDetail,
  options: SessionDetailContentOptions = {}
) {
  const toolInvocations = buildToolInvocations(session.events);
  const errorEvents = session.events.filter((event) =>
    event.eventType.toLowerCase().includes("error")
  );
  const agentNames = new Map(
    session.agents.map((agent) => [agent.externalAgentId, agent.name])
  );

  const nowMs = options.nowMs ?? Date.now();
  const overview = buildOverviewStats(session, toolInvocations, nowMs);
  const sessionAgents = buildSessionAgents(session.agents, session.events);
  const eventData = buildEventData(session, agentNames);

  const costAvailability = deriveCostAvailability(session);
  const costTooltip = getCostTooltip(costAvailability);
  const locPerDollarAvailable =
    costAvailability === CostAvailability.Available ||
    costAvailability === CostAvailability.Subscription;

  const durationWindow = resolveSessionDetailDurationWindow({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    now: new Date(nowMs),
    startedAt: session.startedAt,
    status: session.status,
  });
  const durationValue = resolveSessionWallClockLabel(
    session.startedAt,
    durationWindow,
    nowMs
  );

  return {
    metrics: [
      {
        label: "Duration",
        value: durationValue,
        detail: resolveDurationCaption(durationWindow, durationValue),
      },
      {
        label: "Tokens",
        value: formatTokenCount(
          session.inputTokens +
            session.outputTokens +
            session.cacheReadTokens +
            session.cacheWriteTokens
        ),
        detail: "Input + output + cache",
      },
      {
        label: "Cost",
        value: formatCostLabel(costAvailability, session.estimatedCost),
        detail: `${formatNumber(session.toolUseCount)} tool uses`,
        info: costTooltip ? { what: costTooltip } : undefined,
      },
      {
        label: "Errors",
        value: formatNumber(session.errorCount),
        detail: `${formatNumber(session.agentCount)} agents`,
      },
      {
        label:
          LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionDetailMergedLoc]
            .label,
        value: locPerDollarAvailable
          ? formatSessionLocPerDollar(session)
          : KPI_NO_VALUE,
        detail: "Lines changed per dollar",
      },
    ],
    metadata: [
      { label: "Session ID", value: session.externalSessionId },
      { label: "Repository", value: resolveSessionRepositoryLabel(session) },
      {
        label: "Compute Target",
        value: session.computeTarget.machineName,
      },
      { label: "Started", value: safeFormatDateTime(session.startedAt) },
      {
        label: "Ended",
        value: resolveEndedMetadataValue(session, durationWindow),
      },
    ],
    details: [
      { label: "Worktree", value: session.worktreePath ?? "Unknown" },
      { label: "CWD", value: session.cwd ?? "Unknown" },
    ],
    attribution: session.attribution ? renderJson(session.attribution) : null,
    overview,
    modelUsage: session.tokenUsageByModel.map((usage) => ({
      model: usage.model,
      inputTokens: formatTokenCount(usage.inputTokens),
      outputTokens: formatTokenCount(usage.outputTokens),
      cacheReadTokens: formatTokenCount(usage.cacheReadTokens),
      cacheWriteTokens: formatTokenCount(usage.cacheWriteTokens),
      estimatedCost: formatCost(usage.estimatedCostUsd ?? 0),
    })),
    toolInvocations: toolInvocations.map((tool) => ({
      toolName: tool.toolName,
      count: formatNumber(tool.count),
      firstSeenAt: safeFormatDateTime(tool.firstSeenAt),
      lastSeenAt: safeFormatDateTime(tool.lastSeenAt),
    })),
    errors: errorEvents.map((event) => ({
      id: event.externalEventId,
      eventType: event.eventType,
      createdAt: safeFormatDateTime(event.createdAt),
      summary: event.summary ?? "No error summary provided.",
      rawData:
        event.data === undefined ? null : JSON.stringify(event.data, null, 2),
    })),
    sessionAgents,
    eventData,
    rawMetadata: session.metadata ? renderJson(session.metadata) : null,
  };
}

function renderJson(value: unknown): string {
  return JSON.stringify(value ?? null, null, 2);
}

export function computeSessionLocPerDollar(
  session: Pick<
    AgentSessionDetail,
    | "locPerDollar"
    | "klocPerDollar"
    | "mergedAuthoredPrLinesChanged"
    | "authoredPrLinesChanged"
  > & {
    estimatedCost: number | null;
  }
): number | null {
  if (
    session.locPerDollar !== undefined ||
    session.klocPerDollar !== undefined
  ) {
    return resolveLocPerDollar(session.locPerDollar, session.klocPerDollar);
  }
  return locPerDollarFromLines(
    locPerDollarNumeratorLines(session),
    session.estimatedCost
  );
}

export function formatSessionLocPerDollar(
  session: Pick<
    AgentSessionDetail,
    | "locPerDollar"
    | "klocPerDollar"
    | "mergedAuthoredPrLinesChanged"
    | "authoredPrLinesChanged"
  > & {
    estimatedCost: number | null;
  }
): string {
  return formatLocPerDollar(computeSessionLocPerDollar(session));
}
