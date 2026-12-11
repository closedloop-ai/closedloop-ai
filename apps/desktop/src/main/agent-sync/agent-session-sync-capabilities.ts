import type { ComputeTargetServerCapabilities } from "@repo/api/src/types/compute-target";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  attributionOwnersDerived,
  subscribeAttributionOwnersDerived,
} from "../parse-policy/attribution-owners-derived.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";
import {
  buildAgentSessionSyncSourceKey,
  type SyncContractCapabilities,
} from "./agent-session-sync-source.js";
import type { SessionSyncIdentityAdapter } from "./retained-compute-target-identity.js";

export type AgentSessionSyncCapabilities = {
  compression: boolean;
  activityChunking: boolean;
  prRefChunking: boolean;
  monitoredActivity: boolean;
  spanExtent: boolean;
  humanTurnTimestamps: boolean;
  agentTurnTimestamps: boolean;
  tokenEventOwner: boolean;
  operationEvidencePaging: boolean;
  operationEvidenceUnboundedPaging?: boolean;
  attributionV1?: boolean;
};

export const NO_AGENT_SESSION_SYNC_CAPABILITIES: AgentSessionSyncCapabilities =
  {
    compression: false,
    activityChunking: false,
    prRefChunking: false,
    monitoredActivity: false,
    spanExtent: false,
    humanTurnTimestamps: false,
    agentTurnTimestamps: false,
    tokenEventOwner: false,
    operationEvidencePaging: false,
    operationEvidenceUnboundedPaging: false,
  };

export function captureAgentSessionSyncCapabilities(
  options: AgentSessionSyncServiceOptions
): AgentSessionSyncCapabilities {
  return {
    compression: options.isSyncCompressionSupported?.() ?? false,
    activityChunking: options.isSyncActivityChunkingSupported?.() ?? false,
    prRefChunking: options.isSyncPrRefChunkingSupported?.() ?? false,
    monitoredActivity: options.isSyncMonitoredActivitySupported?.() ?? false,
    spanExtent: options.isSyncSpanExtentSupported?.() ?? false,
    humanTurnTimestamps:
      options.isSyncHumanTurnTimestampsSupported?.() ?? false,
    agentTurnTimestamps:
      options.isSyncAgentTurnTimestampsSupported?.() ?? false,
    tokenEventOwner: sendsTokenEventOwners(options),
    operationEvidencePaging:
      options.isSyncOperationEvidencePagingSupported?.() ?? false,
    operationEvidenceUnboundedPaging:
      options.isSyncOperationEvidenceUnboundedPagingSupported?.() ?? false,
  };
}

export function resolveAgentSessionSyncSourceKey(
  options: AgentSessionSyncServiceOptions
): string | null {
  const computeTargetId = options.getSyncComputeTargetId?.() ?? null;
  return computeTargetId
    ? buildAgentSessionSyncSourceKey(
        computeTargetId,
        captureAgentSessionSyncCapabilities(options).monitoredActivity
      )
    : null;
}

export function capabilitiesFromRegistration(
  capabilities: ComputeTargetServerCapabilities | undefined
): AgentSessionSyncCapabilities {
  return {
    compression: capabilities?.agentSessionSyncCompression === true,
    activityChunking: capabilities?.agentSessionSyncActivityChunking === true,
    prRefChunking: capabilities?.agentSessionSyncPrRefChunking === true,
    monitoredActivity: capabilities?.agentSessionSyncMonitoredActivity === true,
    spanExtent: capabilities?.agentSessionSyncSpanExtent === true,
    humanTurnTimestamps:
      capabilities?.agentSessionSyncHumanTurnTimestamps === true,
    agentTurnTimestamps:
      capabilities?.agentSessionSyncAgentTurnTimestamps === true,
    tokenEventOwner: capabilities?.agentSessionSyncTokenEventOwner === true,
    operationEvidencePaging:
      capabilities?.agentSessionSyncOperationEvidencePaging === true,
    operationEvidenceUnboundedPaging:
      capabilities?.agentSessionSyncOperationEvidenceUnboundedPaging === true,
    ...(capabilities?.agentSessionSyncAttributionV1 === true && {
      attributionV1: true,
    }),
  };
}

export function serverStoresSpanExtent(
  options: AgentSessionSyncServiceOptions
): boolean {
  return options.isSyncSpanExtentSupported?.() ?? false;
}

export function serverStoresHumanTurnTimestamps(
  options: AgentSessionSyncServiceOptions
): boolean {
  return options.isSyncHumanTurnTimestampsSupported?.() ?? false;
}

export function serverStoresAgentTurnTimestamps(
  options: AgentSessionSyncServiceOptions
): boolean {
  return options.isSyncAgentTurnTimestampsSupported?.() ?? false;
}

export function resolveSyncContractCapabilities(
  options: AgentSessionSyncServiceOptions
): SyncContractCapabilities {
  return {
    spanExtent: serverStoresSpanExtent(options),
    humanTurnTimestamps: serverStoresHumanTurnTimestamps(options),
    agentTurnTimestamps: serverStoresAgentTurnTimestamps(options),
    tokenEventOwner: sendsTokenEventOwners(options),
  };
}

export function syncCapabilityAccessors(
  serverCaps: () => AgentSessionSyncCapabilities
): {
  isSyncCompressionSupported: () => boolean;
  isSyncActivityChunkingSupported: () => boolean;
  isSyncPrRefChunkingSupported: () => boolean;
  isSyncMonitoredActivitySupported: () => boolean;
  isSyncSpanExtentSupported: () => boolean;
  isSyncHumanTurnTimestampsSupported: () => boolean;
  isSyncAgentTurnTimestampsSupported: () => boolean;
  isSyncTokenEventOwnerSupported: () => boolean;
  isSyncOperationEvidencePagingSupported: () => boolean;
  isSyncOperationEvidenceUnboundedPagingSupported: () => boolean;
} {
  return {
    isSyncCompressionSupported: () => serverCaps().compression,
    isSyncActivityChunkingSupported: () => serverCaps().activityChunking,
    isSyncPrRefChunkingSupported: () => serverCaps().prRefChunking,
    isSyncMonitoredActivitySupported: () => serverCaps().monitoredActivity,
    isSyncSpanExtentSupported: () => serverCaps().spanExtent,
    isSyncHumanTurnTimestampsSupported: () => serverCaps().humanTurnTimestamps,
    isSyncAgentTurnTimestampsSupported: () => serverCaps().agentTurnTimestamps,
    isSyncTokenEventOwnerSupported: () => serverCaps().tokenEventOwner,
    isSyncOperationEvidencePagingSupported: () =>
      serverCaps().operationEvidencePaging,
    isSyncOperationEvidenceUnboundedPagingSupported: () =>
      serverCaps().operationEvidenceUnboundedPaging === true,
  };
}

export const SessionSyncCapability = {
  capture: captureAgentSessionSyncCapabilities,
  sourceKey: resolveAgentSessionSyncSourceKey,
  spanExtent: serverStoresSpanExtent,
  humanTurnTimestamps: serverStoresHumanTurnTimestamps,
  agentTurnTimestamps: serverStoresAgentTurnTimestamps,
  contract: resolveSyncContractCapabilities,
} as const;

export const SyncCapabilityDowngrade = {
  Compression: "compression",
  ActivityChunking: "activity_chunking",
  PrRefChunking: "pr_ref_chunking",
  MonitoredActivity: "monitored_activity",
  SpanExtent: "span_extent",
  HumanTurnTimestamps: "human_turn_timestamps",
  AgentTurnTimestamps: "agent_turn_timestamps",
  TokenEventOwner: "token_event_owner",
  OperationEvidencePaging: "operation_evidence_paging",
} as const;

export type SyncCapabilityDowngrade =
  (typeof SyncCapabilityDowngrade)[keyof typeof SyncCapabilityDowngrade];

export type CapturedSyncCapabilities = AgentSessionSyncCapabilities;

export function resolveSyncCapabilityDowngrade(input: {
  isPendingChunkDrain: boolean;
  captured: CapturedSyncCapabilities;
  current: AgentSessionSyncCapabilities;
}): SyncCapabilityDowngrade | null {
  const { captured, current, isPendingChunkDrain } = input;
  if (
    sendsOperationEvidencePages(captured) !==
      sendsOperationEvidencePages(current) ||
    (captured.operationEvidenceUnboundedPaging === true) !==
      (current.operationEvidenceUnboundedPaging === true)
  ) {
    return SyncCapabilityDowngrade.OperationEvidencePaging;
  }
  if (isPendingChunkDrain) {
    return null;
  }
  if (captured.compression && !current.compression) {
    return SyncCapabilityDowngrade.Compression;
  }
  if (captured.activityChunking && !current.activityChunking) {
    return SyncCapabilityDowngrade.ActivityChunking;
  }
  if (captured.prRefChunking && !current.prRefChunking) {
    return SyncCapabilityDowngrade.PrRefChunking;
  }
  if (captured.monitoredActivity !== current.monitoredActivity) {
    return SyncCapabilityDowngrade.MonitoredActivity;
  }
  if (captured.spanExtent && !current.spanExtent) {
    return SyncCapabilityDowngrade.SpanExtent;
  }
  if (captured.humanTurnTimestamps && !current.humanTurnTimestamps) {
    return SyncCapabilityDowngrade.HumanTurnTimestamps;
  }
  if (captured.agentTurnTimestamps && !current.agentTurnTimestamps) {
    return SyncCapabilityDowngrade.AgentTurnTimestamps;
  }
  if (captured.tokenEventOwner && !current.tokenEventOwner) {
    return SyncCapabilityDowngrade.TokenEventOwner;
  }
  return null;
}

export type SyncPreSendDeferral =
  | { kind: "capability"; capability: SyncCapabilityDowngrade }
  | { kind: "data-sync-level"; captured: string; current: string };

const UNSET_DATA_SYNC_LEVEL = "unset";

export function resolvePreSendDeferral(input: {
  isPendingChunkDrain: boolean;
  captured: CapturedSyncCapabilities;
  current: AgentSessionSyncCapabilities;
  capturedDataSyncLevel: DataSyncLevel | undefined;
  currentDataSyncLevel: DataSyncLevel | undefined;
}): SyncPreSendDeferral | null {
  const capability = resolveSyncCapabilityDowngrade(input);
  if (capability) {
    return { kind: "capability", capability };
  }
  if (
    input.isPendingChunkDrain ||
    input.capturedDataSyncLevel === input.currentDataSyncLevel
  ) {
    return null;
  }
  return {
    kind: "data-sync-level",
    captured: input.capturedDataSyncLevel ?? UNSET_DATA_SYNC_LEVEL,
    current: input.currentDataSyncLevel ?? UNSET_DATA_SYNC_LEVEL,
  };
}

export function createNegotiatedSessionSyncCapabilities(
  syncTarget: Pick<SessionSyncIdentityAdapter, "computeTargetId">
): {
  recordRegistration(
    computeTargetId: string,
    serverCapabilities: ComputeTargetServerCapabilities | undefined
  ): void;
  current(): AgentSessionSyncCapabilities;
} {
  let negotiated: {
    computeTargetId: string;
    capabilities: AgentSessionSyncCapabilities;
  } | null = null;
  return {
    recordRegistration(computeTargetId, serverCapabilities) {
      negotiated = {
        computeTargetId,
        capabilities: capabilitiesFromRegistration(serverCapabilities),
      };
    },
    current() {
      return negotiated !== null &&
        negotiated.computeTargetId === syncTarget.computeTargetId()
        ? negotiated.capabilities
        : NO_AGENT_SESSION_SYNC_CAPABILITIES;
    },
  };
}

function sendsTokenEventOwners(
  options: AgentSessionSyncServiceOptions
): boolean {
  return tokenEventOwnerGate(options).open;
}

export function logTokenEventOwnerGate(
  options: AgentSessionSyncServiceOptions,
  log: (message: string) => void
): () => void {
  const write = (event: string): void => {
    const gate = tokenEventOwnerGate(options);
    log(
      `attribution owners gate: ${gate.open ? "open" : "closed"} (${event}; server accepts owners: ${gate.serverAcceptsOwners ? "yes" : "no"}, attribution policy: ${gate.attributionPolicy ? "on" : "off"}, owners derived: ${gate.ownersDerived ? "yes" : "no"})`
    );
  };
  write("boot");
  return subscribeAttributionOwnersDerived(() => {
    write("data-revision rebuild completed");
  });
}

function tokenEventOwnerGate(options: AgentSessionSyncServiceOptions): {
  open: boolean;
  serverAcceptsOwners: boolean;
  attributionPolicy: boolean;
  ownersDerived: boolean;
} {
  const serverAcceptsOwners =
    options.isSyncTokenEventOwnerSupported?.() ?? false;
  const attributionPolicy = effectiveParsePolicy().attributionEvidence;
  const ownersDerived = attributionOwnersDerived();
  return {
    open: serverAcceptsOwners && attributionPolicy && ownersDerived,
    serverAcceptsOwners,
    attributionPolicy,
    ownersDerived,
  };
}

export function isEvidencePagingDeferral(
  deferral: SyncPreSendDeferral
): boolean {
  return (
    deferral.kind === "capability" &&
    deferral.capability === SyncCapabilityDowngrade.OperationEvidencePaging
  );
}

export function sendsOperationEvidencePages(
  capabilities: Pick<
    AgentSessionSyncCapabilities,
    "tokenEventOwner" | "operationEvidencePaging"
  >
): boolean {
  return capabilities.tokenEventOwner && capabilities.operationEvidencePaging;
}
