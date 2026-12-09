import {
  AgentSessionCloudSyncState,
  type DeadLetteredCloudSyncState,
} from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import type { DeadLetterLifecycleDeps } from "./agent-session-sync-dead-letter-lifecycle.js";

export type ReadSessionDeadLetterState = (
  externalSessionId: string
) => DeadLetteredCloudSyncState | undefined;

export function classifyDeadLetteredSession(
  externalSessionId: string,
  lane: Pick<
    DeadLetterLifecycleDeps,
    "deadLetteredIds" | "isHistoricalBackfillEnabled"
  >
): DeadLetteredCloudSyncState | undefined {
  const retryAfterMs = lane.deadLetteredIds.get(externalSessionId);
  if (retryAfterMs === undefined) {
    return;
  }
  return Number.isFinite(retryAfterMs) || lane.isHistoricalBackfillEnabled()
    ? AgentSessionCloudSyncState.DeadLetter
    : AgentSessionCloudSyncState.Abandoned;
}
