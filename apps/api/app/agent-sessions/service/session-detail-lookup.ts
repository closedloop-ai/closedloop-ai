import { indexKeyCandidates } from "@/lib/index-key-projection";
import type { AgentSessionUpsertTx } from "./records";

export async function findSessionDetailByAnyIndexKey(
  tx: AgentSessionUpsertTx,
  computeTargetId: string,
  externalSessionId: string
): Promise<{
  detail: Awaited<ReturnType<typeof findSessionDetailByIndexKey>>;
  storedExternalSessionId: string | null;
}> {
  const candidates = indexKeyCandidates(externalSessionId);
  for (const candidate of candidates) {
    const detail = await findSessionDetailByIndexKey(
      tx,
      computeTargetId,
      candidate
    );
    if (detail) {
      return { detail, storedExternalSessionId: candidate };
    }
  }
  return { detail: null, storedExternalSessionId: null };
}

function findSessionDetailByIndexKey(
  tx: AgentSessionUpsertTx,
  computeTargetId: string,
  externalSessionId: string
) {
  return tx.sessionDetail.findUnique({
    where: {
      computeTargetId_externalSessionId: { computeTargetId, externalSessionId },
    },
    select: {
      artifactId: true,
      agents: true,
      monitoredActivityHeldSince: true,
      monitoredActivityHoldPartRetained: true,
      dataRevision: true,
      pendingChunkRevision: true,
      pendingChunkTotal: true,
      pendingChunkReceived: true,
      lastSyncedAt: true,
      pendingChunkAckContract: true,
      dataRevisionDiverged: true,
      harness: true,
      sessionStartedAt: true,
      sessionUpdatedAt: true,
      sessionEndedAt: true,
      activitySegmentRowsStripped: true,
      awaitingInputSince: true,
      authoritativeCostUsd: true,
      estimatedCost: true,
      pullRequests: true,
      inputTokens: true,
      outputTokens: true,
      cacheReadTokens: true,
      cacheWriteTokens: true,
      artifact: {
        select: {
          status: true,
        },
      },
    },
  });
}
