import { POSTGRES_INT4_MAX } from "@closedloop-ai/loops-api/column-limits";
import { canStoreAuthoritativeCostUsd } from "@repo/api/src/constants";
import { FRUSTRATION_RAW_MAX } from "@repo/api/src/frustration-score-contract";
import {
  ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS,
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION as API_AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
} from "@repo/api/src/types/agent-component-sync-schema-version";
import type {
  DesktopAgentSessionsPayload as ParsedDesktopAgentSessionsPayload,
  SyncedAgentSession as ParsedSyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION as API_AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode as ApiAgentSessionSyncMode,
  DesktopAgentSessionsAckReason as ApiDesktopAgentSessionsAckReason,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import { AGENT_SESSION_NAME_MAX_CHARS } from "@repo/api/src/types/agent-session-rename";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  COVERAGE_RATIO_RANGE,
  MAX_ROLLUP_COUNT,
  MAX_TIER_SPEND_USD,
} from "@repo/api/src/types/session-activity-metrics-normalize";
import {
  PR_INT_MAX,
  syncedArtifactRefSchema,
  syncedPrioritySchema,
  syncedSessionPrRefSchema,
} from "@repo/api/src/types/session-artifact-link";
import {
  SYNCED_COMPONENT_VARIANTS_MAX,
  SyncedComponentVariantsTruncatedReason,
} from "@repo/api/src/types/synced-component-content";
import { MAX_METADATA_KEYS } from "@repo/lib/agent-sessions/metadata-preview";
import { protoSafeRecord } from "@repo/lib/security/proto-safe-record";
import { SESSION_TRACE_SOURCE_LIMITS } from "@repo/lib/session-trace/derivation";
import { normalizeRepositoryIdentity } from "@repo/lib/sessions/repository-identity";
import { z } from "zod";
import {
  PostgresJsonDepthExceededError,
  PostgresJsonKeyCollisionError,
  sanitizePostgresJson,
} from "./agent-sessions-text-sanitizer";
import { syncedOperationEvidenceSchema } from "./desktop-agent-sessions-operation-evidence-schema";
import {
  assertPersistedJsonBlobsHaveNoKeyCollision,
  summarizeParseIssues,
} from "./desktop-agent-sessions-parse-guards";
import {
  collectOversizedPullRequestRefDrops,
  type DesktopAgentSessionsPayloadDiagnostic,
  dropOversizedSessionPrRefs,
  filterForwardCompatibleArtifactRefs,
} from "./desktop-agent-sessions-pr-number-preprocess";
import {
  boundedDurationStringSchema,
  ianaTimeZoneSchema,
  isoDateSchema,
  nullableTrimmedStringSchema,
  optionalJsonObjectSchema,
  optionalPreservedTrimmedStringSchema,
  syncedSessionCreatedAtSchema,
  syncedSessionDefinitionWriteHashesSchema,
  syncedSessionDefinitionWriteTimesSchema,
  syncedSessionOwnerBasisSchema,
  truncatedBillingModeSchema,
} from "./desktop-agent-sessions-schema-primitives";
import { acceptedBatchSchemaVersionSchema } from "./desktop-agent-sessions-schema-version";
import {
  syncedAgentSessionTokenEventSchema,
  syncedAgentSessionTokenUsageSchema,
} from "./desktop-agent-sessions-token-schema";
import {
  phaseLoopbackSchema,
  sessionMarkerSchema,
  sessionPhaseSchema,
  sessionSpanSchema,
  sessionThrottleSchema,
  sessionTraceCorrectionSourceSchema,
  sessionTracePhaseSourceSchema,
  sessionTraceThrottleSourceSchema,
} from "./desktop-agent-sessions-trace-schema";

export type { DesktopAgentSessionsPayload } from "@repo/api/src/types/agent-session";

export const DesktopAgentSessionsAckReason = ApiDesktopAgentSessionsAckReason;
export const AGENT_SESSION_SYNC_SCHEMA_VERSION =
  API_AGENT_SESSION_SYNC_SCHEMA_VERSION;

const syncModeValues = Object.values(ApiAgentSessionSyncMode) as [
  (typeof ApiAgentSessionSyncMode)[keyof typeof ApiAgentSessionSyncMode],
  ...(typeof ApiAgentSessionSyncMode)[keyof typeof ApiAgentSessionSyncMode][],
];

export const AGENT_COMPONENT_SYNC_SCHEMA_VERSION =
  API_AGENT_COMPONENT_SYNC_SCHEMA_VERSION;

export const syncedComponentVariantSchema = z.object({
  contentHash: z.string().trim().min(1),
  content: z.string(),
  format: nullableTrimmedStringSchema,
  firstSeenAt: isoDateSchema.nullable().optional(),
  lastSeenAt: isoDateSchema.nullable().optional(),

  usageScopeHash: z.string().trim().min(1).optional(),
});

export const syncedComponentFieldsSchema = z.object({
  externalId: z.string().trim().min(1),
  componentKind: z.string().trim().min(1),
  harness: nullableTrimmedStringSchema,
  name: nullableTrimmedStringSchema,
  componentKey: nullableTrimmedStringSchema,
  version: nullableTrimmedStringSchema,
  description: nullableTrimmedStringSchema,
  sourceUrl: nullableTrimmedStringSchema,
  installPath: nullableTrimmedStringSchema,
  packId: nullableTrimmedStringSchema,
  scope: nullableTrimmedStringSchema,
  projectPath: nullableTrimmedStringSchema,
  metadata: optionalJsonObjectSchema,

  content: z.string().nullable().optional(),
  contentHash: nullableTrimmedStringSchema,

  contentFirstSeenAt: isoDateSchema.nullable().optional(),

  usageScopeHash: z.string().trim().min(1).optional(),

  variants: z.array(syncedComponentVariantSchema).optional(),

  variantsTruncated: z.boolean().optional(),

  variantsTruncatedReason: z.string().nullish(),

  resolvedState: z
    .enum(["resolved", "unresolved", "inaccessible", "missing"])
    .optional(),
  firstSeenAt: isoDateSchema.nullable().optional(),
  lastSeenAt: isoDateSchema.nullable().optional(),
  uninstalledAt: isoDateSchema.nullable().optional(),

  definitionHash: nullableTrimmedStringSchema,
  normalizerContractVersion: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .optional(),
  accessState: z.enum(["accessible", "inaccessible"]).nullable().optional(),
  scannedAt: isoDateSchema.nullable().optional(),
});

export const syncedComponentSchema = syncedComponentFieldsSchema.transform(
  capSyncedComponentVariants
);

export const desktopAgentComponentsPayloadSchema = z.object({
  schemaVersion: z.literal(ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS),
  batchId: z.string().uuid(),
  syncMode: z.enum(syncModeValues),
  componentCount: z.number().int().nonnegative(),

  components: z.array(syncedComponentSchema),
});

export type DesktopAgentComponentsPayload = z.infer<
  typeof desktopAgentComponentsPayloadSchema
>;

export const syncedComponentUsageSchema = z.object({
  componentKind: z.string().trim().min(1),
  componentKey: z.string().trim().min(1),
  externalComponentId: nullableTrimmedStringSchema,
  harness: nullableTrimmedStringSchema,
  invocations: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  firstInvokedAt: isoDateSchema.nullable().optional(),
  lastInvokedAt: isoDateSchema.nullable().optional(),

  gitBranch: nullableTrimmedStringSchema,

  componentVersionHash: nullableTrimmedStringSchema,

  isFirstAttributedSkill: z.boolean().optional(),
});

export const syncedAgentSessionAnalyticsSchema = z.object({
  startedAt: isoDateSchema.nullable().optional(),
  startedDay: nullableTrimmedStringSchema,

  status: nullableTrimmedStringSchema,
  harness: nullableTrimmedStringSchema,
  isHuman: z.boolean(),
  humanTurns: z.number().int().nonnegative(),
  agentTurns: z.number().int().nonnegative(),
  eventCount: z.number().int().nonnegative(),
  toolInvocations: z.number().int().nonnegative(),
  errorEvents: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),

  estimatedCostUsd: z.number().finite().nonnegative().nullable().optional(),
  runtimeMs: z.number().int().nonnegative().nullable().optional(),
  updatedAt: isoDateSchema.nullable().optional(),
});

export const sessionPrSchema = z.object({
  num: z.union([z.number().int().nonnegative(), z.string().trim().min(1)]),
  title: z.string().trim().min(1),
  status: z.string().trim().min(1),
});

export const activityBucketSchema = z.object({
  label: z.string().trim().min(1),
  cIn: z.number().finite().nonnegative(),
  cOut: z.number().finite().nonnegative(),
  cCache: z.number().finite().nonnegative(),
  total: z.number().int().nonnegative(),
  toolStart: z.number().int().nonnegative(),
  tl0: z.number().int().nonnegative().nullable(),

  byModel: protoSafeRecord(
    z.string().trim().min(1),
    z.object({
      cIn: z.number().finite().nonnegative(),
      cOut: z.number().finite().nonnegative(),
      cCache: z.number().finite().nonnegative(),
    })
  ),

  binStartMs: z.number().finite().optional(),
  binEndMs: z.number().finite().optional(),
});

export const syncedActivitySegmentRowSchema = z
  .object({
    phase: z.string().trim().min(1),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
    confidence: z.number().finite().min(0).max(1),

    evidenceLayers: z.array(z.string().trim().min(1)),
    version: z.number().int().nonnegative(),
    workItemRef: nullableTrimmedStringSchema,
    subagentId: nullableTrimmedStringSchema,
  })
  .refine((segment) => segment.startMs < segment.endMs, {
    message: "activity_segment_bounds_invalid",
    path: ["endMs"],
  });

export const syncedAgentSessionAgentSchema = z.object({
  externalAgentId: z.string().trim().min(1),
  name: z.string().trim().min(1),
  type: z.string().trim().min(1),
  subagentType: nullableTrimmedStringSchema,
  status: z.string().trim().min(1),
  currentTool: nullableTrimmedStringSchema,
  startedAt: isoDateSchema.nullable().optional(),
  updatedAt: isoDateSchema.nullable().optional(),
  endedAt: isoDateSchema.nullable().optional(),
  awaitingInputSince: isoDateSchema.nullable().optional(),
  parentExternalAgentId: nullableTrimmedStringSchema,
  metadata: optionalJsonObjectSchema,
});

const tierSpendSchema = z
  .number()
  .finite()
  .min(0)
  .max(MAX_TIER_SPEND_USD)
  .nullish()
  .catch(null);

const rollupCountSchema = z
  .number()
  .int()
  .nonnegative()
  .max(MAX_ROLLUP_COUNT)
  .nullish()
  .catch(null);

export const syncedSessionActivityMetricsSchema = z.object({
  autonomyBand: z.string().trim().min(1).nullish().catch(null),
  coverage: z
    .number()
    .finite()
    .min(COVERAGE_RATIO_RANGE.min)
    .max(COVERAGE_RATIO_RANGE.max)
    .nullish()
    .catch(null),
  spendLowConfUsd: tierSpendSchema,
  spendMediumConfUsd: tierSpendSchema,
  spendHighConfUsd: tierSpendSchema,
  segmentCount: rollupCountSchema,
  coveredSegmentCount: rollupCountSchema,
  classifierVersion: rollupCountSchema,
  metricVersion: rollupCountSchema,
});

export const syncedAgentSessionEventSchema = z.object({
  externalEventId: z.string().trim().min(1),
  agentExternalId: nullableTrimmedStringSchema,
  eventType: z.string().trim().min(1),
  toolName: nullableTrimmedStringSchema,
  createdAt: isoDateSchema,
});

const syncedAgentSessionAttributionSchema = z
  .object({
    repositoryFullName: nullableTrimmedStringSchema.transform(
      normalizeRepositoryIdentity
    ),
    worktreePath: nullableTrimmedStringSchema,

    sourceArtifactId: nullableTrimmedStringSchema,
    sourceLoopId: nullableTrimmedStringSchema,
    baseBranch: nullableTrimmedStringSchema,
  })
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const boundedLocFieldSchema = z.number().int().nonnegative().max(PR_INT_MAX);

const authoritativeCostUsdSchema = z
  .number()
  .finite()
  .nonnegative()
  .optional()
  .transform((value) =>
    value !== undefined && canStoreAuthoritativeCostUsd(value)
      ? value
      : undefined
  );

export const syncedAgentSessionSchema = z.object({
  externalSessionId: z.string().trim().min(1),
  name: nullableTrimmedStringSchema,

  nameOverride: optionalPreservedTrimmedStringSchema.transform((value) =>
    typeof value === "string"
      ? value.slice(0, AGENT_SESSION_NAME_MAX_CHARS)
      : value
  ),

  priority: syncedPrioritySchema,
  createdAt: syncedSessionCreatedAtSchema,
  status: z.string().trim().min(1),

  billingMode: truncatedBillingModeSchema,
  harness: nullableTrimmedStringSchema,
  cwd: nullableTrimmedStringSchema,
  model: nullableTrimmedStringSchema,
  startedAt: isoDateSchema,
  updatedAt: isoDateSchema,
  endedAt: isoDateSchema.nullable().optional(),
  awaitingInputSince: isoDateSchema.nullable().optional(),

  endsWithError: z.boolean().nullish(),
  metadata: optionalJsonObjectSchema,
  attribution: syncedAgentSessionAttributionSchema,

  deviceTimeZone: ianaTimeZoneSchema,
  ownerBasis: syncedSessionOwnerBasisSchema,
  definitionWriteHashes: syncedSessionDefinitionWriteHashesSchema,
  definitionWriteTimes: syncedSessionDefinitionWriteTimesSchema,

  branch: optionalPreservedTrimmedStringSchema,
  prs: z.array(sessionPrSchema).nullish(),

  wallClock: boundedDurationStringSchema,
  activeAgent: boundedDurationStringSchema,
  waitingUser: boundedDurationStringSchema,
  linesAdded: boundedLocFieldSchema.nullable().optional(),
  linesRemoved: boundedLocFieldSchema.nullable().optional(),
  filesChanged: boundedLocFieldSchema.nullable().optional(),
  gitDiffStats: z
    .object({
      linesAdded: boundedLocFieldSchema,
      linesRemoved: boundedLocFieldSchema,
      filesChanged: boundedLocFieldSchema,
      source: z.string().trim().min(1),
    })
    .nullable()
    .optional(),
  branchDiffStats: z
    .object({
      linesAdded: boundedLocFieldSchema,
      linesRemoved: boundedLocFieldSchema,
      filesChanged: boundedLocFieldSchema,
      source: z.string().trim().min(1),
    })
    .nullable()
    .optional(),
  turns: z.number().int().nonnegative().nullable().optional(),
  steeringEpisodes: z.number().int().nonnegative().nullable().optional(),
  autonomy: z.number().int().min(0).max(100).nullable().optional(),
  activityBuckets: z.array(activityBucketSchema).nullish(),

  activitySegmentRows: z.array(syncedActivitySegmentRowSchema).nullish(),

  activityMetrics: syncedSessionActivityMetricsSchema.nullish(),

  activitySegmentRowsTruncated: z.boolean().nullish(),

  activitySegmentRowsStripped: z.boolean().nullish(),

  prRefsPaginated: z.boolean().nullish(),
  // ISS-14597: marks an `artifactRefs` part of a sequence that pages them; see
  // `SyncedAgentSession.artifactRefsPaginated`.
  artifactRefsPaginated: z.boolean().nullish(),

  metadataWithheldKeys: z
    .array(z.string())
    .max(MAX_METADATA_KEYS)
    .nullish()
    .catch(undefined),
  span: sessionSpanSchema.nullish(),
  markers: z.array(sessionMarkerSchema).nullish(),
  throttles: z.array(sessionThrottleSchema).nullish(),
  tracePhaseSources: z.array(sessionTracePhaseSourceSchema).nullish(),
  throttleSources: z.array(sessionTraceThrottleSourceSchema).nullish(),
  correctionSources: z.array(sessionTraceCorrectionSourceSchema).nullish(),

  phases: z.array(sessionPhaseSchema).nullish(),
  phaseIterations: z.record(z.string(), z.number().int().positive()).nullish(),
  phaseLoopbacks: z.array(phaseLoopbackSchema).nullish(),

  frustrationRaw: z.number().int().min(0).max(FRUSTRATION_RAW_MAX).nullish(),

  frustrationScoreVersion: z
    .number()
    .int()
    .min(1)
    .max(FRUSTRATION_RAW_MAX)
    .nullish(),

  authoritativeCostUsd: authoritativeCostUsdSchema,
  dataRevision: z.number().int().nullish(),

  chunk: z
    .object({
      index: z.number().int().min(0),
      total: z.number().int().min(1).max(POSTGRES_INT4_MAX),
      operationEvidencePages: z.literal(true).optional().catch(undefined),
    })
    .refine((value) => value.index < value.total, {
      message: "chunk.index must be < chunk.total",
    })
    .nullish(),
  operationEvidence: syncedOperationEvidenceSchema,

  operationEvidenceContinuation: syncedOperationEvidenceSchema,

  artifactRefs: z
    .preprocess(
      filterForwardCompatibleArtifactRefs,
      z.array(syncedArtifactRefSchema).optional()
    )
    .optional(),
  prRefs: z
    .preprocess(
      dropOversizedSessionPrRefs,
      z.array(syncedSessionPrRefSchema).optional()
    )
    .optional(),
  agents: z.array(syncedAgentSessionAgentSchema),
  events: z.array(syncedAgentSessionEventSchema),
  tokenUsageByModel: z.array(syncedAgentSessionTokenUsageSchema),

  tokenEvents: z.array(syncedAgentSessionTokenEventSchema).optional(),
  sessionAnalytics: syncedAgentSessionAnalyticsSchema.nullish(),

  components: z.array(syncedComponentUsageSchema).optional(),
});

const desktopAgentSessionsBatchIdSchema = z.string().uuid();

const desktopAgentSessionsBatchIdEnvelopeSchema = z.object({
  batchId: desktopAgentSessionsBatchIdSchema,
});

export const desktopAgentSessionsPayloadObjectSchema = z.object({
  schemaVersion: acceptedBatchSchemaVersionSchema,
  batchId: desktopAgentSessionsBatchIdSchema,
  syncMode: z.enum(syncModeValues),
  sessionCount: z.number().int().nonnegative(),

  sessions: z.array(syncedAgentSessionSchema),

  encoding: z.nativeEnum(SyncPayloadEncoding).optional(),

  wantsAcceptedSessionIds: z.boolean().optional(),

  dataSyncLevel: z.nativeEnum(DataSyncLevel).optional(),
});

const desktopAgentSessionsPayloadSchema =
  desktopAgentSessionsPayloadObjectSchema.superRefine((value, ctx) => {
    if (value.sessionCount !== value.sessions.length) {
      ctx.addIssue({
        code: "custom",
        path: ["sessionCount"],
        message: "session_count_mismatch",
      });
    }
    for (const [index, session] of value.sessions.entries()) {
      const sourcePayload = {
        tracePhaseSources: session.tracePhaseSources,
        throttleSources: session.throttleSources,
        correctionSources: session.correctionSources,
      };
      const bytes = Buffer.byteLength(JSON.stringify(sourcePayload));
      if (bytes > SESSION_TRACE_SOURCE_LIMITS.aggregatePayloadBytes) {
        ctx.addIssue({
          code: "custom",
          path: ["sessions", index],
          message: "session_trace_source_payload_too_large",
        });
      }
    }
  });

export type DesktopAgentSessionsParseResult =
  | {
      diagnostics?: DesktopAgentSessionsPayloadDiagnostic[];
      ok: true;
      kind: "batch";
      payload: ParsedDesktopAgentSessionsPayload;
    }
  | { ok: false; reason: string };

export function parseDesktopAgentSessionsPayload(
  payload: unknown
): DesktopAgentSessionsParseResult {
  let sanitizedPayload: unknown;
  try {
    sanitizedPayload = sanitizePostgresJson(payload);
    assertPersistedJsonBlobsHaveNoKeyCollision(payload);
  } catch (error) {
    if (error instanceof PostgresJsonDepthExceededError) {
      return { ok: false, reason: "payload_nested_too_deeply" };
    }
    if (error instanceof PostgresJsonKeyCollisionError) {
      return { ok: false, reason: "payload_sanitized_key_collision" };
    }
    throw error;
  }

  const parsed = desktopAgentSessionsPayloadSchema.safeParse(sanitizedPayload);
  const diagnostics = collectOversizedPullRequestRefDrops(sanitizedPayload);
  if (!parsed.success) {
    return {
      ok: false,
      reason: summarizeParseIssues(parsed.error.issues),
    };
  }

  return {
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
    ok: true,
    kind: "batch",
    payload: {
      schemaVersion: parsed.data.schemaVersion,
      batchId: parsed.data.batchId,
      syncMode: parsed.data.syncMode,
      sessionCount: parsed.data.sessionCount,
      sessions: parsed.data.sessions as ParsedSyncedAgentSession[],

      ...(parsed.data.encoding ? { encoding: parsed.data.encoding } : {}),

      ...(parsed.data.wantsAcceptedSessionIds === true
        ? { wantsAcceptedSessionIds: true }
        : {}),

      ...(parsed.data.dataSyncLevel === undefined
        ? {}
        : { dataSyncLevel: parsed.data.dataSyncLevel }),
    },
  };
}

function capSyncedComponentVariants(
  component: z.infer<typeof syncedComponentFieldsSchema>
): z.infer<typeof syncedComponentFieldsSchema> {
  const { variants } = component;
  if (!variants || variants.length <= SYNCED_COMPONENT_VARIANTS_MAX) {
    return component;
  }
  return {
    ...component,
    variants: variants.slice(0, SYNCED_COMPONENT_VARIANTS_MAX),
    variantsTruncated: true,
    variantsTruncatedReason: SyncedComponentVariantsTruncatedReason.FamilyCap,
  };
}

export function readDesktopAgentSessionsBatchId(
  payload: unknown
): string | undefined {
  const parsed = desktopAgentSessionsBatchIdEnvelopeSchema.safeParse(payload);
  return parsed.success ? parsed.data.batchId : undefined;
}
