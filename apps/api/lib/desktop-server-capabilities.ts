import type { ComputeTargetServerCapabilities } from "@repo/api/src/types/compute-target";

export function buildDesktopServerCapabilities(): ComputeTargetServerCapabilities {
  return {
    agentSessionSync: true,
    agentSessionSyncCompression: true,
    agentSessionSyncActivityChunking: true,
    agentSessionSyncPrRefChunking: true,
    agentSessionSyncMonitoredActivity: true,
    agentSessionSyncSpanExtent: true,
    agentSessionSyncHumanTurnTimestamps: true,
    agentSessionSyncAgentTurnTimestamps: true,
    agentSessionSyncTokenEventOwner: true,
    agentSessionSyncOperationEvidencePaging: true,
    agentSessionSyncOperationEvidenceUnboundedPaging: true,
  };
}
