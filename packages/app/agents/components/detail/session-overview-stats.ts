import type {
  AgentSessionDetail,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import { resolveSessionDetailDurationWindow } from "@repo/app/agents/lib/session-detail-duration-window";
import type { SessionOverviewStats } from "@repo/app/agents/lib/session-types";
import {
  isSessionMainAgent,
  resolveSubagentCount,
} from "@repo/app/agents/lib/subagent-transcripts";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import {
  resolveSessionWallClockLabel,
  resolveSessionWallClockMs,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { normalizeDateTimeString } from "./session-datetime-format";
import {
  EVENT_RATE_UNAVAILABLE,
  resolveDurationCaption,
} from "./session-detail-captions";

const MAX_SUBAGENT_TYPE_ENTRIES = 8;

export function buildOverviewStats(
  session: AgentSessionDetail,
  toolInvocations: Array<{ toolName: string; count: number }>,
  nowMs: number
): SessionOverviewStats {
  const durationWindow = resolveSessionDetailDurationWindow({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    now: new Date(nowMs),
    startedAt: session.startedAt,
    status: session.status,
  });
  const totalDurationMs = resolveSessionWallClockMs(
    session.startedAt,
    durationWindow,
    nowMs
  );
  const totalMinutes =
    totalDurationMs === null || totalDurationMs <= 0
      ? null
      : totalDurationMs / 60_000;
  const eventMix = new Map<string, number>();
  const { rankedSubagentTypes, compactions } = buildSubagentTypeTally(
    session.agents
  );
  const subagentCount = resolveSubagentCount(session);
  for (const event of session.events) {
    eventMix.set(event.eventType, (eventMix.get(event.eventType) ?? 0) + 1);
  }

  const activeAgent = session.agents.find((agent) =>
    ["working", "active", "running"].some((token) =>
      agent.status.toLowerCase().includes(token)
    )
  );
  const overviewDurationLabel = resolveSessionWallClockLabel(
    session.startedAt,
    durationWindow,
    nowMs
  );

  return {
    totalEvents: session.events.length,
    toolCalls: session.toolUseCount,
    subagents: subagentCount,
    compactions,
    errors: session.errorCount,
    durationLabel: overviewDurationLabel,
    durationDetail: resolveDurationCaption(
      durationWindow,
      overviewDurationLabel
    ),
    eventRateHint:
      totalMinutes === null
        ? EVENT_RATE_UNAVAILABLE
        : `${formatNumber(
            Math.round(session.events.length / totalMinutes)
          )} events / min`,
    topTools: toolInvocations.slice(0, 6),
    subagentTypes: rankedSubagentTypes.slice(0, MAX_SUBAGENT_TYPE_ENTRIES),
    subagentTypesOmitted: Math.max(
      rankedSubagentTypes.length - MAX_SUBAGENT_TYPE_ENTRIES,
      0
    ),
    subagentTypesOmittedAgentCount: rankedSubagentTypes
      .slice(MAX_SUBAGENT_TYPE_ENTRIES)
      .reduce((total, entry) => total + entry.count, 0),
    subagentTypesAvailable: session.agents.length > 0 && subagentCount !== null,
    tokens: {
      cacheReadTokens: session.cacheReadTokens,
      cacheWriteTokens: session.cacheWriteTokens,
      inputTokens: session.inputTokens,
      outputTokens: session.outputTokens,
    },
    eventMix: [...eventMix.entries()].map(([eventType, count]) => ({
      eventType,
      count,
    })),
    activeAgent: activeAgent
      ? {
          name: activeAgent.name,
          currentTool: activeAgent.currentTool,
        }
      : null,
  };
}

export function buildToolInvocations(events: SyncedAgentSessionEvent[]) {
  const grouped = new Map<
    string,
    {
      toolName: string;
      count: number;
      firstSeenAt: string;
      lastSeenAt: string;
    }
  >();
  for (const event of events) {
    const toolName = event.toolName?.trim();
    if (!toolName) {
      continue;
    }
    const createdAt = normalizeDateTimeString(event.createdAt);
    const existing = grouped.get(toolName);
    if (!existing) {
      grouped.set(toolName, {
        toolName,
        count: 1,
        firstSeenAt: createdAt,
        lastSeenAt: createdAt,
      });
      continue;
    }
    existing.count += 1;
    if (createdAt < existing.firstSeenAt) {
      existing.firstSeenAt = createdAt;
    }
    if (createdAt > existing.lastSeenAt) {
      existing.lastSeenAt = createdAt;
    }
  }
  return [...grouped.values()].sort((left, right) => right.count - left.count);
}

function buildSubagentTypeTally(agents: AgentSessionDetail["agents"]): {
  rankedSubagentTypes: Array<{
    label: string;
    count: number;
    isCompaction: boolean;
  }>;
  compactions: number;
} {
  const subagentTypes = new Map<string, number>();
  let compactions = 0;
  for (const agent of agents) {
    const label = agent.subagentType ?? agent.type;
    if (!isSessionMainAgent(agent)) {
      subagentTypes.set(label, (subagentTypes.get(label) ?? 0) + 1);
    }
    if (
      label.toLowerCase().includes("compact") ||
      agent.name.toLowerCase().includes("compact")
    ) {
      compactions += 1;
    }
  }
  const entries = [...subagentTypes.entries()].map(([label, count]) => ({
    label,
    count,
    isCompaction: label.toLowerCase().includes("compact"),
  }));
  return {
    rankedSubagentTypes: entries.sort((left, right) =>
      right.count === left.count
        ? left.label.localeCompare(right.label)
        : right.count - left.count
    ),
    compactions,
  };
}
