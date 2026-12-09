import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionAttribution,
  SyncedAgentSessionEvent,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import type { JsonObject } from "@repo/api/src/types/common";
import { syncedAgentSessionAgentSchema } from "@/lib/desktop-agent-sessions-schema";
import { toNumber } from "@/lib/prisma-number";
import {
  type JsonArrayIncompleteness,
  JsonArrayIncompleteReason,
  readJsonArray,
  toMetadata,
} from "./coercion";
import type { AgentSessionDetailRecord, SessionTotals } from "./records";

export type SyncedAgentRoster = {
  agents: SyncedAgentSessionAgent[];
  incomplete?: JsonArrayIncompleteness;
};

export type ReconciledAgentRoster = SyncedAgentRoster & {
  countShortfall: boolean;
};

export function reconcileAgentRoster(
  roster: SyncedAgentRoster,
  agentCount: number
): ReconciledAgentRoster {
  const incomplete = roster.incomplete;
  if (incomplete?.reason === JsonArrayIncompleteReason.UnreadableValue) {
    return { ...roster, countShortfall: false };
  }
  const unreadableMembers = incomplete?.unreadableMembers ?? 0;
  const shortfall = agentCount - roster.agents.length;
  if (shortfall <= unreadableMembers) {
    return { ...roster, countShortfall: false };
  }
  return {
    agents: roster.agents,
    incomplete: {
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers: shortfall,
    },
    countShortfall: unreadableMembers === 0,
  };
}

export function toSyncedAgentRoster(value: unknown): SyncedAgentRoster {
  const read = readJsonArray<SyncedAgentSessionAgent>(
    value,
    syncedAgentSessionAgentSchema
  );
  return read.incomplete === undefined
    ? { agents: read.members }
    : { agents: read.members, incomplete: read.incomplete };
}

export function toUnreadableAgents(
  incomplete: JsonArrayIncompleteness
): number | null {
  return incomplete.reason === JsonArrayIncompleteReason.UnreadableMembers
    ? incomplete.unreadableMembers
    : null;
}

export function toRosterIntegrity(roster: SyncedAgentRoster): {
  rosterIncomplete?: { unreadableAgents: number | null };
} {
  const incomplete = roster.incomplete;
  return incomplete === undefined
    ? {}
    : {
        rosterIncomplete: { unreadableAgents: toUnreadableAgents(incomplete) },
      };
}

export function toTokenUsageBreakdown(
  rows: AgentSessionDetailRecord["tokenUsageByModel"]
): SyncedAgentSessionTokenUsage[] {
  return rows.map((row) => ({
    model: row.model,
    inputTokens: toNumber(row.inputTokens),
    outputTokens: toNumber(row.outputTokens),
    cacheReadTokens: toNumber(row.cacheReadTokens),
    cacheWriteTokens: toNumber(row.cacheWriteTokens),
    cacheWrite5mTokens:
      row.cacheWrite5mTokens == null ? null : toNumber(row.cacheWrite5mTokens),
    cacheWrite1hTokens:
      row.cacheWrite1hTokens == null ? null : toNumber(row.cacheWrite1hTokens),
    estimatedCostUsd: toNumber(row.estimatedCost),
  }));
}

export function normalizeTokenUsage(
  rows: readonly SyncedAgentSessionTokenUsage[]
): SyncedAgentSessionTokenUsage[] {
  const byModel = new Map<string, SyncedAgentSessionTokenUsage>();

  for (const row of rows) {
    const existing = byModel.get(row.model);
    if (!existing) {
      byModel.set(row.model, {
        ...row,
        estimatedCostUsd: row.estimatedCostUsd ?? 0,
      });
      continue;
    }

    existing.inputTokens += row.inputTokens;
    existing.outputTokens += row.outputTokens;
    existing.cacheReadTokens += row.cacheReadTokens;
    existing.cacheWriteTokens += row.cacheWriteTokens;
    if (row.cacheWrite1hTokens != null || existing.cacheWrite1hTokens != null) {
      existing.cacheWrite5mTokens =
        (existing.cacheWrite5mTokens ?? 0) + (row.cacheWrite5mTokens ?? 0);
      existing.cacheWrite1hTokens =
        (existing.cacheWrite1hTokens ?? 0) + (row.cacheWrite1hTokens ?? 0);
    }
    existing.estimatedCostUsd =
      (existing.estimatedCostUsd ?? 0) + (row.estimatedCostUsd ?? 0);
  }

  return [...byModel.values()];
}

export function toAttribution(
  session: Pick<AgentSessionDetailRecord, "repositoryFullName" | "worktreePath">
): SyncedAgentSessionAttribution | null {
  const attribution: SyncedAgentSessionAttribution = {
    repositoryFullName: session.repositoryFullName,
    worktreePath: session.worktreePath,
  };
  return Object.values(attribution).some((value) => value != null)
    ? attribution
    : null;
}

export function sumTokenUsage(
  rows: readonly SyncedAgentSessionTokenUsage[]
): SessionTotals {
  return rows.reduce<SessionTotals>(
    (totals, row) => ({
      inputTokens: totals.inputTokens + row.inputTokens,
      outputTokens: totals.outputTokens + row.outputTokens,
      cacheReadTokens: totals.cacheReadTokens + row.cacheReadTokens,
      cacheWriteTokens: totals.cacheWriteTokens + row.cacheWriteTokens,
      estimatedCost: totals.estimatedCost + (row.estimatedCostUsd ?? 0),
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
    }
  );
}

export function toBoundedDetailEvents(
  rows: AgentSessionDetailRecord["events"]
): {
  events: SyncedAgentSessionEvent[];
  truncation: { eventsTruncated?: true };
} {
  const events = rows
    .slice(0, SESSION_DETAIL_EVENT_MAX_ROWS)
    .map(toSyncedDetailEvent);
  return {
    events,
    truncation:
      rows.length > SESSION_DETAIL_EVENT_MAX_ROWS
        ? { eventsTruncated: true }
        : {},
  };
}

export function toSyncedDetailEvent(
  row: AgentSessionDetailRecord["events"][number]
): SyncedAgentSessionEvent {
  return {
    externalEventId: row.externalEventId,
    agentExternalId: row.agentExternalId,
    eventType: row.eventType,
    toolName: row.toolName,
    createdAt: row.eventCreatedAt.toISOString(),
  };
}

/**
 * The stored session as its turn items are projected. `turnInput` is the one
 * derivation both the turn projection and the token-event bucket breakpoints
 * read: the buckets attribute exactly only while their breakpoints come from
 * the same events, metadata and roster the turns are cut from.
 */
export type DetailTurnSource = {
  turnInput: {
    events: SyncedAgentSessionEvent[];
    metadata: JsonObject | null;
    agents: SyncedAgentSessionAgent[];
  };
  truncation: { eventsTruncated?: true };
  roster: ReconciledAgentRoster;
};

/**
 * ISS-6890: the roster is read member by member and reconciled against the
 * stored `agentCount`, because a null, empty, or merely short blob parses
 * without a single failure while the count survives.
 */
export function toDetailTurnSource(
  record: Pick<
    AgentSessionDetailRecord,
    "events" | "metadata" | "agents" | "agentCount"
  >
): DetailTurnSource {
  const { events, truncation } = toBoundedDetailEvents(record.events);
  const roster = reconcileAgentRoster(
    toSyncedAgentRoster(record.agents),
    record.agentCount
  );
  return {
    turnInput: {
      events,
      metadata: toMetadata(record.metadata),
      agents: roster.agents,
    },
    truncation,
    roster,
  };
}
