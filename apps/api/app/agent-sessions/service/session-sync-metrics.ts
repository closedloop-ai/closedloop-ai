export const SessionSyncMetric = {
  PoisonedWatermarkRepaired: "agent_sessions.sync.poisoned_watermark_repaired",
  TokenEventAgentOwnerChanged:
    "agent_sessions.sync.token_event_agent_owner_changed",
  TokenEventSourceDuplicateSkipped:
    "agent_sessions.sync.token_event_source_duplicate_skipped",
  TokenEventModelTooLongDropped:
    "agent_sessions.sync.token_event_model_too_long_dropped",
  PrStatePreservedOnTie: "agent_sessions.sync.pr_state_preserved_on_tie",
  SequenceAssemblingHoldExpired:
    "agent_sessions.sync.sequence_assembling_hold_expired",

  UsageCountOverflowDropped: "agent_sessions.sync.usage_count_overflow_dropped",

  UnstorableCounterDropped: "agent_sessions.sync.unstorable_counter_dropped",

  SentinelRevisionHeld: "agent_sessions.sync.sentinel_revision_held",

  UnmodelledStatusFolded: "agent_sessions.sync.unmodelled_status_folded",

  ContradictorySessionEndDropped:
    "agent_sessions.sync.contradictory_session_end_dropped",

  ImplausibleCreatedAtDropped:
    "agent_sessions.sync.implausible_created_at_dropped",

  ImplausibleDefinitionWriteTimeDropped:
    "agent_sessions.sync.implausible_definition_write_time_dropped",

  DefinitionWriteHashDropped:
    "agent_sessions.sync.definition_write_hash_dropped",

  MonitoredActivityOutcomeRecorded:
    "agent_sessions.sync.monitored_activity_outcome_recorded",

  MonitoredActivityCollisionHandled:
    "agent_sessions.sync.monitored_activity_collision_handled",

  SliceFailed: "agent_sessions.sync.slice_failed",

  ObservedRepositoryRecorded:
    "agent_sessions.sync.observed_repository_recorded",

  ObservedRepositoryWriteFailed:
    "agent_sessions.sync.observed_repository_write_failed",

  IngestRuntimeBudgetDeferred:
    "agent_sessions.sync.ingest_runtime_budget_deferred",

  IngestSessionDeadlineExceeded:
    "agent_sessions.sync.ingest_session_deadline_exceeded",

  SessionWithheldFromAck: "agent_sessions.sync.session_withheld_from_ack",

  ActivityTilingSliceRefused:
    "agent_sessions.sync.activity_tiling_slice_refused",

  OrphanedChunkMarkerCleared:
    "agent_sessions.sync.orphaned_chunk_marker_cleared",

  OrphanedChunkMarkerSkippedUnconfirmedAck:
    "agent_sessions.sync.orphaned_chunk_marker_skipped_unconfirmed_ack",

  RowLevelAckNotRequested: "agent_sessions.sync.row_level_ack_not_requested",

  InvocationGenerationHashUnverified:
    "agent_sessions.sync.invocation_generation_hash_unverified",

  InvocationGenerationActivated:
    "agent_sessions.sync.invocation_generation_activated",
} as const;

export type SessionSyncMetric =
  (typeof SessionSyncMetric)[keyof typeof SessionSyncMetric];

export const UNSTORABLE_SESSION_DETAIL_FIELD_PREFIX = "sessionDetail.";

export const UNSTORABLE_ROLLUP_FIELD_PREFIX = "usageRollup.";

export const DefinitionWriteHashDropReason = {
  Malformed: "malformed",
  OverCap: "over_cap",
} as const;
export type DefinitionWriteHashDropReason =
  (typeof DefinitionWriteHashDropReason)[keyof typeof DefinitionWriteHashDropReason];
