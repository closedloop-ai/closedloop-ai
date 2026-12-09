import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { AgentSessionSyncCapabilities } from "./agent-session-sync-capabilities.js";
import {
  type PendingChunks,
  resolvePendingChunkTransition,
} from "./agent-session-sync-pending-chunks.js";

export function resolveCapturedPendingChunkTransition(
  pending: PendingChunks | null,
  capabilities: AgentSessionSyncCapabilities,
  dataSyncLevel: DataSyncLevel | undefined
) {
  return resolvePendingChunkTransition(
    pending,
    capabilities.compression,
    capabilities.activityChunking,
    capabilities.monitoredActivity,
    dataSyncLevel,
    undefined,
    capabilities.prRefChunking,
    capabilities.tokenEventOwner,
    capabilities.operationEvidencePaging,
    capabilities.operationEvidenceUnboundedPaging === true
  );
}
