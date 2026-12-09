import {
  AGENT_COMPONENT_INVOCATION_SYNC_INTEGRITY_SESSION_ID,
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
} from "../agent-sync/agent-component-invocation-sync-constants.js";
import { isReadableRowTimestamp } from "../agent-sync/invocation-sync-rejection-policy.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";

export async function readInvocationSyncOutboxObservedThroughMs(
  transaction: DesktopPrismaReader
): Promise<number | undefined> {
  const marker =
    await transaction.agentComponentInvocationSyncCursor.findUnique({
      where: {
        sourceKey_externalSessionId: {
          sourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
          externalSessionId:
            AGENT_COMPONENT_INVOCATION_SYNC_INTEGRITY_SESSION_ID,
        },
      },
      select: { updatedAt: true },
    });
  if (marker === null || !isReadableRowTimestamp(marker.updatedAt)) {
    return undefined;
  }
  return Date.parse(marker.updatedAt);
}

export function shouldRecordInvocationSyncOutboxObservation(
  nowMs: number,
  observedThroughMs: number | undefined
): boolean {
  return observedThroughMs === undefined || nowMs > observedThroughMs;
}

export function recordInvocationSyncOutboxObservedThroughMs(
  prisma: DesktopPrisma,
  observedThroughMs: number
): Promise<number> {
  const observedThrough = new Date(observedThroughMs).toISOString();
  return prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_cursors
         (source_key, external_session_id, external_generation_id,
          source_sequence, updated_at)
       VALUES ($1, $2, $2, 0, $3)
       ON CONFLICT (source_key, external_session_id) DO UPDATE SET
         updated_at = excluded.updated_at`,
      AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
      AGENT_COMPONENT_INVOCATION_SYNC_INTEGRITY_SESSION_ID,
      observedThrough
    )
  );
}
