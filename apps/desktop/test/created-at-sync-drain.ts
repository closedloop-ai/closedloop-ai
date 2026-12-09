import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { settleSelfContinuedDrain } from "./agent-session-sync-service-fixtures.js";

export async function drainSentSessions(
  source: AgentSessionSyncSource,
  computeTargetId: string
): Promise<SyncedAgentSession[]> {
  const sent: SyncedAgentSession[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => computeTargetId,
    sendBatch: (batch) => {
      sent.push(...batch.sessions);
      return Promise.resolve({ accepted: true as const });
    },
  });
  service.start();
  try {
    await settleSelfContinuedDrain(service);
  } finally {
    service.stop();
  }
  return sent;
}
