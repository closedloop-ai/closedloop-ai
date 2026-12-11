import { createSessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import {
  type SharedAgentSessionLocCost,
  sessionLocCost,
} from "./session-loc-cost.js";
import { sumTokenUsage } from "./session-usage-totals.js";
import { coerceNonEmptyString } from "./shared-agent-sessions-query.js";

export async function readSharedAgentSessionLocCosts(
  source: AgentSessionSyncSource | null | undefined,
  ids: readonly string[]
): Promise<Map<string, SharedAgentSessionLocCost>> {
  const byId = new Map<string, SharedAgentSessionLocCost>();
  if (!source || ids.length === 0) {
    return byId;
  }
  const orderedIds = ids
    .map((id) => coerceNonEmptyString(id))
    .filter((id): id is string => id !== null);
  if (orderedIds.length === 0) {
    return byId;
  }
  if (source.loadSessionLocCosts) {
    const entries = await source.loadSessionLocCosts(orderedIds);
    return new Map(
      entries.map(({ sessionId, locCost }) => [sessionId, locCost])
    );
  }
  const loaded = await source.loadSyncedSessions(
    orderedIds,
    createSessionAttributionResolverCache(),
    { omitEventData: true }
  );
  for (const session of loaded) {
    byId.set(
      session.externalSessionId,
      sessionLocCost(session, sumTokenUsage(session))
    );
  }
  return byId;
}
