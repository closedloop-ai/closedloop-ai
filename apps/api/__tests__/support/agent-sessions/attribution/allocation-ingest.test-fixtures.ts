import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";

export type StoredAllocationSession = {
  organizationId: string;
  agentSessionId: string;
};

export function allocationIngestPayload(
  session: SyncedAgentSession
): DesktopAgentSessionsPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  };
}

export async function ingestedSessionId(
  organizationId: string,
  externalSessionId: string
): Promise<string> {
  const detail = await withDb((db) =>
    db.sessionDetail.findFirst({
      where: { externalSessionId, artifact: { organizationId } },
      select: { artifactId: true },
    })
  );
  if (!detail) {
    throw new Error(`the ingest stored no session for ${externalSessionId}`);
  }
  return detail.artifactId;
}

export function readStoredAllocationShares(session: StoredAllocationSession) {
  return withDb((db) =>
    db.agentSessionAllocationShare.findMany({
      where: {
        organizationId: session.organizationId,
        sessionArtifactId: session.agentSessionId,
      },
      orderBy: [{ recipientArtifactId: "asc" }, { bucketStart: "asc" }],
    })
  );
}

export function readStoredAllocation(session: StoredAllocationSession) {
  return withDb((db) =>
    db.agentSessionAllocation.findFirst({
      where: {
        organizationId: session.organizationId,
        sessionArtifactId: session.agentSessionId,
      },
    })
  );
}

export function sumShareTokens(
  shares: readonly { provenTokens: bigint; estimatedTokens: bigint }[]
): bigint {
  return shares.reduce(
    (total, share) => total + share.provenTokens + share.estimatedTokens,
    0n
  );
}
