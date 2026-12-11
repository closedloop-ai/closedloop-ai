import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { JsonArrayIncompleteReason } from "./coercion";
import {
  type ReconciledAgentRoster,
  toUnreadableAgents,
} from "./synced-payload";

export const CORRUPT_AGENT_ROSTER_EVENT = "agent_session_roster_unreadable";

export const CorruptAgentRosterReason = {
  UnreadableMembers: "unreadable_members",
  UnreadableBlob: "unreadable_blob",
  CountShortfall: "count_shortfall",
} as const;
export type CorruptAgentRosterReason =
  (typeof CorruptAgentRosterReason)[keyof typeof CorruptAgentRosterReason];

export type CorruptAgentRosterContext = {
  sessionId: string;
  organizationId: string;
  agentCount: number;
};

type CorruptAgentRosterScope = {
  organizationId: string;
  reason: CorruptAgentRosterReason;
};

type ThrottleKeyParts = CorruptAgentRosterScope & {
  sessionId: string;
};

const KEY_DELIMITER = "|";

export const corruptAgentRosterThrottle =
  new FixedWindowEmissionThrottle<ThrottleKeyParts>({
    onFlush: (parts, suppressedCount, cause) =>
      emitAggregate(parts, suppressedCount, cause),
  });

export const CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET = 10;

export const corruptAgentRosterOrgBudget =
  new FixedWindowEmissionThrottle<CorruptAgentRosterScope>({
    maxPerWindow: CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET,
    onFlush: (scope, suppressedCount, cause) =>
      emitAggregate(scope, suppressedCount, cause),
  });

export function reportCorruptAgentRoster(
  roster: ReconciledAgentRoster,
  context: CorruptAgentRosterContext
): void {
  const incomplete = roster.incomplete;
  if (incomplete === undefined) {
    return;
  }
  const scope: CorruptAgentRosterScope = {
    organizationId: context.organizationId,
    reason: toCorruptAgentRosterReason(roster),
  };
  const parts: ThrottleKeyParts = { ...scope, sessionId: context.sessionId };

  try {
    const now = Date.now();
    const budget = corruptAgentRosterOrgBudget.record(
      buildScopeKey(scope),
      scope,
      now
    );
    if (budget.flushedSuppressedCount > 0) {
      emitAggregate(
        scope,
        budget.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (!budget.emit) {
      return;
    }
    const decision = corruptAgentRosterThrottle.record(
      buildKey(parts),
      parts,
      now
    );
    if (decision.flushedSuppressedCount > 0) {
      emitAggregate(
        parts,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      log.warn(CORRUPT_AGENT_ROSTER_EVENT, {
        ...parts,
        agentCount: context.agentCount,
        readableAgents: roster.agents.length,
        unreadableAgents: toUnreadableAgents(incomplete),
        occurrences: 1,
      });
    }
  } catch (error) {
    log.warn("[agent-sessions] Failed to report a corrupt agent roster", {
      event: CORRUPT_AGENT_ROSTER_EVENT,
      sessionId: context.sessionId,
      error: parseError(error),
    });
  }
}

function toCorruptAgentRosterReason(
  roster: ReconciledAgentRoster
): CorruptAgentRosterReason {
  if (roster.incomplete?.reason === JsonArrayIncompleteReason.UnreadableValue) {
    return CorruptAgentRosterReason.UnreadableBlob;
  }
  return roster.countShortfall
    ? CorruptAgentRosterReason.CountShortfall
    : CorruptAgentRosterReason.UnreadableMembers;
}

function buildKey(parts: ThrottleKeyParts): string {
  return [parts.organizationId, parts.sessionId, parts.reason].join(
    KEY_DELIMITER
  );
}

function buildScopeKey(scope: CorruptAgentRosterScope): string {
  return [scope.organizationId, scope.reason].join(KEY_DELIMITER);
}

function emitAggregate(
  parts: CorruptAgentRosterScope & { sessionId?: string },
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(CORRUPT_AGENT_ROSTER_EVENT, {
    ...parts,
    occurrences,
    aggregated: true,
    flushedBy,
  });
}
