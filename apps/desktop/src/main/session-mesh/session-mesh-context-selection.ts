import { pruneDeliveredLocally } from "./session-mesh-receipts.js";
import { isSessionMeshOwnSessionAgent } from "./session-mesh-session-registry.js";

const DELIVERIES_PER_CONTEXT = 4;
const ROSTER_CONTEXTS_MAX = 500;

export function selectSessionMeshPeers<
  A extends { agentId: string; lineage?: unknown },
>(
  agents: readonly A[],
  agentId: string,
  ownSessionId: string | undefined
): A[] {
  return agents.filter(
    (agent) =>
      agent.agentId !== agentId &&
      !isSessionMeshOwnSessionAgent(agent.lineage, ownSessionId)
  );
}

export function selectSessionMeshDeliveries<
  D extends { message: { id: string } },
>(
  deliveries: readonly D[],
  deliveredLocally: Map<string, number>,
  sessionKey: string,
  now: number
): D[] {
  pruneDeliveredLocally(deliveredLocally, now);
  return deliveries
    .filter(
      (delivery) =>
        !deliveredLocally.has(`${sessionKey}:${delivery.message.id}`)
    )
    .slice(0, DELIVERIES_PER_CONTEXT);
}

export function repeatsSessionMeshRosterContext(
  lastRosterContext: Map<string, string>,
  sessionKey: string,
  context: string
): boolean {
  if (lastRosterContext.get(sessionKey) === context) {
    return true;
  }
  if (lastRosterContext.size >= ROSTER_CONTEXTS_MAX) {
    lastRosterContext.delete(lastRosterContext.keys().next().value ?? "");
  }
  lastRosterContext.set(sessionKey, context);
  return false;
}
