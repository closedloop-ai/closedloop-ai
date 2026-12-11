import type { JsonObject } from "./common";

export type ComputeTargetServerCapabilities = {
  computeTargetSigning?: boolean;
  agentSessionSync?: boolean;
  agentSessionSyncCompression?: boolean;
  agentSessionSyncActivityChunking?: boolean;
  agentSessionSyncPrRefChunking?: boolean;
  agentSessionSyncMonitoredActivity?: boolean;
  agentSessionSyncSpanExtent?: boolean;
  agentSessionSyncHumanTurnTimestamps?: boolean;
  agentSessionSyncAgentTurnTimestamps?: boolean;
  agentSessionSyncTokenEventOwner?: boolean;
  agentSessionSyncOperationEvidencePaging?: boolean;
  agentSessionSyncOperationEvidenceUnboundedPaging?: boolean;
  agentSessionSyncAttributionV1?: boolean;
};

export type ComputeTarget = {
  id: string;
  organizationId: string;
  userId: string;
  machineName: string;
  platform: string;
  gatewayId?: string;
  capabilities: JsonObject;
  supportedOperations: string[];
  lastSeenAt: Date;
  isOnline: boolean;
  /**
   * @deprecated ISS-12617 retired target sharing. The API still sends `false`
   * so a client built before the change keeps parsing; ISS-12450 removes the
   * field once no such client can be served.
   */
  isSharedWithOrg?: boolean;
  serverCapabilities?: ComputeTargetServerCapabilities;
  ownerName?: string;
  createdAt: Date;
  updatedAt: Date;
};
