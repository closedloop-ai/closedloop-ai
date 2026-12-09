import { z } from "zod";
import {
  type SyncTelemetryAttributes,
  TelemetryAttribute,
} from "./src/attributes";
import {
  boundedText,
  TELEMETRY_UUID_PATTERN,
  TelemetryTextMaxLength,
} from "./src/schema-primitives";

export const SyncReason = {
  AckClearFailed: "ack_clear_failed",
  AckOmitted: "ack_omitted",
  AckTimeout: "ack_timeout",
  GenerationConflict: "generation_conflict",
  PartConflict: "part_conflict",
  ProtocolUnsupported: "protocol_unsupported",
  RateLimited: "rate_limited",
  SessionMissing: "session_missing",
  SourceMissing: "source_missing",
  TransportTimeout: "transport_timeout",
  TransportUnavailable: "transport_unavailable",
  IngestionFailed: "ingestion_failed",
  UploadConflict: "upload_conflict",
  ValidationFailed: "validation_failed",
  FeatureDisabled: "feature_disabled",
  LocallyOversized: "locally_oversized",
  TargetNotOwned: "target_not_owned",
  TransportError: "transport_error",
  Unauthenticated: "unauthenticated",
  Unhydratable: "unhydratable",
  LaneGaveUp: "lane_gave_up",
  LocalReadFailed: "local_read_failed",
} as const;

export type SyncReason = (typeof SyncReason)[keyof typeof SyncReason];

export const SyncLane = {
  SessionMetadata: "session_metadata",
  InvocationParts: "invocation_parts",
  TranscriptArchive: "transcript_archive",
  ComponentInventory: "component_inventory",
  TraceComments: "trace_comments",
} as const;

export type SyncLane = (typeof SyncLane)[keyof typeof SyncLane];

export const SyncOutcome = {
  Success: "success",
  Failure: "failure",
  DeadLetter: "dead_letter",
} as const;

export type SyncOutcome = (typeof SyncOutcome)[keyof typeof SyncOutcome];

export const SyncPayloadShaping = {
  Whole: "whole",
  ChunkedHead: "chunked_head",
  ChunkedTail: "chunked_tail",
  ChunkTailDiscarded: "chunk_tail_discarded",
  TilingStripped: "tiling_stripped",
} as const;

export type SyncPayloadShaping =
  (typeof SyncPayloadShaping)[keyof typeof SyncPayloadShaping];

export const LaneGiveUpSource = {
  EnvironmentalGate: "environmental_gate",
  RowCeiling: "row_ceiling",
} as const;

export type LaneGiveUpSource =
  (typeof LaneGiveUpSource)[keyof typeof LaneGiveUpSource];

const SyncTelemetryShape = {
  [TelemetryAttribute.SyncEvent]: z.enum(["batch"]).optional(),
  [TelemetryAttribute.SyncOutcome]: z.enum(SyncOutcome).optional(),
  [TelemetryAttribute.SyncPayloadBytes]: z.number().int().min(0).optional(),
  [TelemetryAttribute.SyncLatencyMs]: z.number().finite().min(0).optional(),
  [TelemetryAttribute.SyncReason]: z.enum(SyncReason).optional(),
  [TelemetryAttribute.SyncLane]: z.enum(SyncLane).optional(),
  [TelemetryAttribute.SyncDeadLetteredCount]: z
    .number()
    .int()
    .min(0)
    .optional(),
  [TelemetryAttribute.SyncBatchId]: z
    .string()
    .regex(TELEMETRY_UUID_PATTERN)
    .optional(),
  [TelemetryAttribute.SyncSessionCount]: z.number().int().min(0).optional(),
  [TelemetryAttribute.SyncAttempt]: z.number().int().min(1).optional(),
  [TelemetryAttribute.SyncPayloadShaping]: z
    .enum(SyncPayloadShaping)
    .optional(),
  [TelemetryAttribute.SyncTilingStrippedCount]: z
    .number()
    .int()
    .min(0)
    .optional(),
  [TelemetryAttribute.SyncFreshestSessionLagMs]: z
    .number()
    .int()
    .min(0)
    .optional(),
  [TelemetryAttribute.AppOrganizationId]: boundedText(
    TelemetryTextMaxLength.AppOrganizationId
  ).optional(),
  [TelemetryAttribute.AppOperatingMode]: z
    .enum(["single_player", "multiplayer"])
    .optional(),
} satisfies Record<
  (typeof SyncTelemetryAttributes)[number],
  z.ZodType<unknown, unknown>
>;

export const SyncTelemetrySchema = z.object(SyncTelemetryShape).strict();

export type SyncTelemetry = z.infer<typeof SyncTelemetrySchema>;

export const SyncBatchCounterName = "sync.batch.count";

const SyncBatchCounterShape = {
  [TelemetryAttribute.SyncOutcome]: z.enum(SyncOutcome),
  [TelemetryAttribute.SyncLane]: z.enum(SyncLane).optional(),
} satisfies Record<string, z.ZodType<unknown, unknown>>;

export const SyncBatchCounterSchema = z.object(SyncBatchCounterShape).strict();

export type SyncBatchCounter = z.infer<typeof SyncBatchCounterSchema>;

export const SyncBurndownGaugeName = {
  ItemsRemaining: "sync.burndown.items_remaining",
  OldestPendingAgeMs: "sync.burndown.oldest_pending_age_ms",
  DeadLettered: "sync.burndown.dead_lettered",
} as const;

export type SyncBurndownGaugeName =
  (typeof SyncBurndownGaugeName)[keyof typeof SyncBurndownGaugeName];

const SyncBurndownGaugeShape = {
  [TelemetryAttribute.SyncLane]: z.enum(SyncLane),
} satisfies Record<string, z.ZodType<unknown, unknown>>;

export const SyncBurndownGaugeSchema = z
  .object(SyncBurndownGaugeShape)
  .strict();

export type SyncBurndownGauge = z.infer<typeof SyncBurndownGaugeSchema>;
