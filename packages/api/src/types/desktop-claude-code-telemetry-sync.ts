import { z } from "zod";

export const DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION = 3;

export const SUPPORTED_DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSIONS: readonly number[] =
  [1, 2, 3];

export function isSupportedDesktopClaudeCodeTelemetrySyncProtocolVersion(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    SUPPORTED_DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSIONS.includes(
      value
    )
  );
}

export const DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_REQUEST_MAX_BYTES = 262_144;

export const DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_PER_REQUEST = 200;

export const DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_DROP_COUNTERS_PER_REQUEST = 32;

export const DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS = 32;

export const DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS = 100;

export const DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_PLUGIN_ROWS = 32;

export const CLAUDE_CODE_TELEMETRY_TEXT_MAX = 512;

export const ClaudeCodeTranscriptAttribution = {
  Matched: "matched",
  Seated: "seated",
  Ambiguous: "ambiguous",
  Unmatched: "unmatched",
} as const;
export type ClaudeCodeTranscriptAttribution =
  (typeof ClaudeCodeTranscriptAttribution)[keyof typeof ClaudeCodeTranscriptAttribution];

const degradableTextSchema = z
  .string()
  .max(CLAUDE_CODE_TELEMETRY_TEXT_MAX)
  .optional()
  .catch(undefined);

export const DesktopClaudeCodeTelemetrySyncAckReason = {
  ValidationFailed: "validation_failed",
  Forbidden: "forbidden",
  RateLimited: "rate_limited",
  IngestionFailed: "ingestion_failed",
  ProtocolUnsupported: "protocol_unsupported",
  SessionNotFound: "session_not_found",
} as const;
export type DesktopClaudeCodeTelemetrySyncAckReason =
  (typeof DesktopClaudeCodeTelemetrySyncAckReason)[keyof typeof DesktopClaudeCodeTelemetrySyncAckReason];

export const DesktopClaudeCodeTelemetrySyncErrorCode = {
  ValidationFailed: "claude_code_telemetry_sync_validation_failed",
  Forbidden: "claude_code_telemetry_sync_forbidden",
  RateLimited: "claude_code_telemetry_sync_rate_limited",
  IngestionFailed: "claude_code_telemetry_sync_ingestion_failed",
  ProtocolUnsupported: "claude_code_telemetry_sync_protocol_unsupported",
  InternalError: "claude_code_telemetry_sync_internal_error",
} as const;
export type DesktopClaudeCodeTelemetrySyncErrorCode =
  (typeof DesktopClaudeCodeTelemetrySyncErrorCode)[keyof typeof DesktopClaudeCodeTelemetrySyncErrorCode];

export const ClaudeCodeTelemetryDropReason = {
  ReceiverBackpressure: "receiver_backpressure",
  NormalizerUnusable: "normalizer_unusable",
  PersistenceRejected: "persistence_rejected",
  NaturalKeyCollision: "natural_key_collision",
} as const;
export type ClaudeCodeTelemetryDropReason =
  (typeof ClaudeCodeTelemetryDropReason)[keyof typeof ClaudeCodeTelemetryDropReason];

const countSchema = z.number().int().nonnegative();

export const CLAUDE_CODE_USD_DECIMAL_PATTERN = /^\d{1,8}(?:\.\d{1,6})?$/;
export const CLAUDE_CODE_USD_DECIMAL_PLACES = 6;
export const CLAUDE_CODE_MAX_USD_EXCLUSIVE = 100_000_000;
const usdDecimalSchema = z
  .string()
  .max(CLAUDE_CODE_TELEMETRY_TEXT_MAX)
  .regex(CLAUDE_CODE_USD_DECIMAL_PATTERN);

export const desktopClaudeCodeComponentTelemetrySchema = z.object({
  attributionKey: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  attributionSource: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  agentName: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  skillName: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  pluginName: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  mcpServerName: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  mcpToolName: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  querySource: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  speed: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  effort: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  costEventCount: countSchema,
  costUsd: usdDecimalSchema.optional(),
  marketplaceName: degradableTextSchema,
  agentTranscriptAttribution: degradableTextSchema,
  skillTranscriptAttribution: degradableTextSchema,
});
export type DesktopClaudeCodeComponentTelemetryInput = z.input<
  typeof desktopClaudeCodeComponentTelemetrySchema
>;

export const CLAUDE_CODE_BIGINT_TEXT_PATTERN = /^\d+$/;

export const CLAUDE_CODE_MAX_BIGINT = 9_223_372_036_854_775_807n;

const bigIntTextSchema = z
  .string()
  .max(CLAUDE_CODE_TELEMETRY_TEXT_MAX)
  .regex(CLAUDE_CODE_BIGINT_TEXT_PATTERN)
  .refine((value) => BigInt(value) <= CLAUDE_CODE_MAX_BIGINT, {
    message: "exceeds the BIGINT column range",
  });

export const desktopClaudeCodeDropCounterSchema = z.object({
  harness: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  reason: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  droppedCount: bigIntTextSchema,
  firstObservedAt: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  lastObservedAt: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
});
export type DesktopClaudeCodeDropCounterInput = z.input<
  typeof desktopClaudeCodeDropCounterSchema
>;

export const CLAUDE_CODE_SECONDS_DECIMAL_PATTERN = /^\d{1,11}(?:\.\d{1,3})?$/;
export const CLAUDE_CODE_SECONDS_DECIMAL_PLACES = 3;
export const CLAUDE_CODE_MAX_SECONDS_EXCLUSIVE = 100_000_000_000;
const secondsDecimalSchema = z
  .string()
  .max(CLAUDE_CODE_TELEMETRY_TEXT_MAX)
  .regex(CLAUDE_CODE_SECONDS_DECIMAL_PATTERN);

export const desktopClaudeCodeActiveTimeTelemetrySchema = z.object({
  activityType: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  seconds: secondsDecimalSchema,
});
export type DesktopClaudeCodeActiveTimeTelemetryInput = z.input<
  typeof desktopClaudeCodeActiveTimeTelemetrySchema
>;

export const desktopClaudeCodeLinesOfCodeTelemetrySchema = z.object({
  model: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  changeType: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  lineCount: bigIntTextSchema,
});
export type DesktopClaudeCodeLinesOfCodeTelemetryInput = z.input<
  typeof desktopClaudeCodeLinesOfCodeTelemetrySchema
>;

export const desktopClaudeCodeSessionIdentityTelemetrySchema = z.object({
  organizationId: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  identitySource: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  terminalType: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  appVersion: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  appEntrypoint: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
});
export type DesktopClaudeCodeSessionIdentityTelemetryInput = z.input<
  typeof desktopClaudeCodeSessionIdentityTelemetrySchema
>;

export const desktopClaudeCodePluginTelemetrySchema = z.object({
  pluginKey: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  pluginName: degradableTextSchema,
  pluginVersion: degradableTextSchema,
  marketplaceName: degradableTextSchema,
});
export type DesktopClaudeCodePluginTelemetryInput = z.input<
  typeof desktopClaudeCodePluginTelemetrySchema
>;

export const desktopClaudeCodeSessionTelemetrySchema = z.object({
  externalSessionId: z.string().min(1).max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  harness: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX),
  costEventCount: countSchema.optional(),
  apiRequestCount: countSchema.optional(),
  errorEventCount: countSchema.optional(),
  permissionEventCount: countSchema.optional(),
  permissionModeChangeCount: countSchema.optional(),
  mcpServerConnectionCount: countSchema.optional(),
  toolResultCount: countSchema.optional(),
  authEventCount: countSchema.optional(),
  pluginEventCount: countSchema.optional(),
  sessionStartCount: countSchema.optional(),
  llmRequestCount: countSchema.optional(),
  costEventUsd: usdDecimalSchema.optional(),
  apiRequestCostUsdMicros: z.string().regex(/^\d+$/).max(40).optional(),
  observedFrom: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  observedTo: z.string().max(CLAUDE_CODE_TELEMETRY_TEXT_MAX).optional(),
  components: z
    .array(desktopClaudeCodeComponentTelemetrySchema)
    .max(DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_PER_REQUEST)
    .default([]),
  componentsTruncated: z.boolean().optional(),
  activeTime: z
    .array(desktopClaudeCodeActiveTimeTelemetrySchema)
    .max(DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_ROWS)
    .optional(),
  activeTimeTruncated: z.boolean().optional(),
  linesOfCode: z
    .array(desktopClaudeCodeLinesOfCodeTelemetrySchema)
    .max(DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_ROWS)
    .optional(),
  linesOfCodeTruncated: z.boolean().optional(),
  identity: desktopClaudeCodeSessionIdentityTelemetrySchema.optional(),
  plugins: z
    .array(desktopClaudeCodePluginTelemetrySchema.optional().catch(undefined))
    .max(DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_PLUGIN_ROWS)
    .optional()
    .catch(undefined),
  pluginsTruncated: z.boolean().optional().catch(true),
});
export type DesktopClaudeCodeSessionTelemetryInput = z.input<
  typeof desktopClaudeCodeSessionTelemetrySchema
>;

export const desktopClaudeCodeTelemetrySyncRequestSchema = z
  .object({
    protocolVersion: z
      .number()
      .int()
      .default(DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION),
    session: desktopClaudeCodeSessionTelemetrySchema.optional(),
    dropCounters: z
      .array(desktopClaudeCodeDropCounterSchema)
      .max(DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_DROP_COUNTERS_PER_REQUEST)
      .default([]),
  })
  .refine(
    (value) => value.session !== undefined || value.dropCounters.length > 0,
    { message: "a delivery must carry a session, a drop counter, or both" }
  );
export type DesktopClaudeCodeTelemetrySyncRequest = z.infer<
  typeof desktopClaudeCodeTelemetrySyncRequestSchema
>;

export type DesktopClaudeCodeTelemetrySyncAck = {
  accepted: boolean;
  protocolVersion: number;
  externalSessionId?: string;
  componentsRecorded?: number;
  dropCountersRecorded?: number;
  reason?: DesktopClaudeCodeTelemetrySyncAckReason | string;
};

export const desktopClaudeCodeTelemetrySyncAckSchema = z.object({
  accepted: z.boolean(),
  protocolVersion: z.number(),
  externalSessionId: z.string().optional().catch(undefined),
  componentsRecorded: countSchema.optional().catch(undefined),
  dropCountersRecorded: countSchema.optional().catch(undefined),
  reason: z.string().optional().catch(undefined),
} satisfies Record<keyof DesktopClaudeCodeTelemetrySyncAck, z.ZodTypeAny>);

export type DesktopClaudeCodeTelemetrySyncResponse =
  DesktopClaudeCodeTelemetrySyncAck;
