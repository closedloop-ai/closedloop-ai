export const AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY =
  "agent_component_invocations" as const;
export const AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID =
  "__invocation_sync_state__" as const;
export const AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID =
  "__invocation_sync_backfill__" as const;
export const AGENT_COMPONENT_INVOCATION_SYNC_INTEGRITY_SESSION_ID =
  "__invocation_sync_integrity__" as const;

export const AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX =
  `${AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY}:` as const;

export function buildAgentComponentInvocationSyncSourceKey(
  computeTargetId: string
): string {
  return `${AGENT_COMPONENT_INVOCATION_SYNC_DELIVERY_KEY_PREFIX}${computeTargetId}`;
}

export const AgentComponentInvocationSyncLocalError = {
  GenerationItemLimitExceeded: "generation_item_limit_exceeded",
  GenerationWireLimitExceeded: "generation_wire_limit_exceeded",
  InvalidPersistedPayload: "invalid_persisted_payload",
  WirePayloadContractViolation: "wire_payload_contract_violation",
  InvalidPersistedDurabilityState: "invalid_persisted_durability_state",
  DuplicateInvocationId: "duplicate_invocation_id",
  CorruptCreatedAt: "corrupt_created_at",
  SessionMissingHorizonExhausted: "session_missing_horizon_exhausted",
  EnvironmentalStallExhausted: "environmental_stall_exhausted",
} as const;
export type AgentComponentInvocationSyncLocalError =
  (typeof AgentComponentInvocationSyncLocalError)[keyof typeof AgentComponentInvocationSyncLocalError];

export const AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE =
  "agent_component_invocation_sync_outbox" as const;
