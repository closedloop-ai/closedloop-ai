import { z } from "zod";
import {
  type AgentComponentFindingsIngestDisposition,
  isAgentComponentFindingsDispositionConsistentWithFunnel,
  isAgentComponentFindingsIngestDisposition,
} from "./agent-component-findings-disposition.ts";
import { isAgentComponentFindingsStoredFunnel } from "./agent-component-findings-funnel.ts";
import {
  AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES,
  AGENT_COMPONENT_INVOCATION_MAX_TOKENS,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_BATCH_BYTES,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_PARTS,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS,
  AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  type AgentComponentInvocationSyncItem,
  type AgentComponentInvocationSyncProtocolVersion,
  AgentComponentInvocationUsageMeasurement,
  agentComponentInvocationSyncProtocolVersionForItems,
  agentComponentInvocationSyncUsageProtocolVersionForItems,
  hasAgentComponentInvocationSubagentUsage,
  hasAgentComponentInvocationTelemetry,
  isCanonicalAgentComponentInvocationCost,
  LINE_BEARING_INVOCATION_KINDS,
  SUCCESS_BEARING_INVOCATION_KINDS,
  USAGE_BEARING_INVOCATION_KINDS,
} from "./agent-component-invocation.ts";
import {
  hasAgentComponentInvocationLines,
  isValidInvocationLineCount,
} from "./agent-component-invocation-lines.ts";
import { postgresStorableTextSchema } from "./postgres-text.ts";
import { PR_INT_MAX } from "./session-artifact-link.ts";
import {
  parsableTimestampSchema,
  pgRangedTimestampSchema,
} from "./sync-timestamp.ts";

const textEncoder = new TextEncoder();
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const nonEmptyStringSchema = postgresStorableTextSchema(
  z.string().trim().min(1)
);
const optionalNonEmptyStringSchema = nonEmptyStringSchema.optional();
const optionalStorableTextSchema = postgresStorableTextSchema(
  z.string()
).optional();
const anchorTimestampSchema = postgresStorableTextSchema(
  parsableTimestampSchema
);
const wireTimestampSchema = postgresStorableTextSchema(pgRangedTimestampSchema);

const protocolVersionSchema = z.union(
  AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS.map((version) =>
    z.literal(version)
  ) as [
    z.ZodLiteral<AgentComponentInvocationSyncProtocolVersion>,
    ...z.ZodLiteral<AgentComponentInvocationSyncProtocolVersion>[],
  ]
);

const invocationKindSchema = z.enum(
  Object.values(AgentComponentInvocationKind) as [
    AgentComponentInvocationKind,
    ...AgentComponentInvocationKind[],
  ]
);
const attributionStatusSchema = z.enum(
  Object.values(AgentComponentInvocationAttributionStatus) as [
    AgentComponentInvocationAttributionStatus,
    ...AgentComponentInvocationAttributionStatus[],
  ]
);
const evidenceClassSchema = z.enum(
  Object.values(AgentComponentInvocationEvidenceClass) as [
    AgentComponentInvocationEvidenceClass,
    ...AgentComponentInvocationEvidenceClass[],
  ]
);
const optionalFindingsDispositionSchema = z
  .custom<AgentComponentFindingsIngestDisposition>(
    isAgentComponentFindingsIngestDisposition
  )
  .optional();

const optionalAttributionSourceSchema = z
  .enum(
    Object.values(AgentComponentInvocationAttributionSource) as [
      AgentComponentInvocationAttributionSource,
      ...AgentComponentInvocationAttributionSource[],
    ]
  )
  .optional();

const relationshipSchema = z.enum(
  Object.values(AgentComponentInvocationRelationship) as [
    AgentComponentInvocationRelationship,
    ...AgentComponentInvocationRelationship[],
  ]
);

const anchorSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal(AgentComponentInvocationAnchorKind.Event),
      eventId: nonEmptyStringSchema,
      providerToolUseId: optionalNonEmptyStringSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal(AgentComponentInvocationAnchorKind.Agent),
      agentId: nonEmptyStringSchema,
      externalAgentId: optionalNonEmptyStringSchema,
      transcriptFileId: optionalNonEmptyStringSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal(AgentComponentInvocationAnchorKind.UserTurn),
      userTurnId: nonEmptyStringSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal(AgentComponentInvocationAnchorKind.Timestamp),
      timestamp: anchorTimestampSchema,
      ordinal: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      kind: z.literal(AgentComponentInvocationAnchorKind.Session),
    })
    .strict(),
]);

const optionalTokenCountSchema = z
  .number()
  .int()
  .nonnegative()
  .max(AGENT_COMPONENT_INVOCATION_MAX_TOKENS)
  .optional();

const optionalEstimatedCostSchema = z
  .number()
  .refine(isCanonicalAgentComponentInvocationCost, "invalid_estimated_cost")
  .optional();

const optionalLineCountSchema = z
  .number()
  .refine(isValidInvocationLineCount, "invalid_line_count")
  .optional();

const optionalFindingsCountSchema = z
  .number()
  .int()
  .nonnegative()
  .max(AGENT_COMPONENT_INVOCATION_MAX_TOKENS)
  .optional();

const optionalUsageMeasurementSchema = z
  .enum(
    Object.values(AgentComponentInvocationUsageMeasurement) as [
      AgentComponentInvocationUsageMeasurement,
      ...AgentComponentInvocationUsageMeasurement[],
    ]
  )
  .optional();

const invocationSyncItemShape = {
  externalInvocationId: nonEmptyStringSchema,
  sourceSessionId: nonEmptyStringSchema,
  childSessionId: optionalNonEmptyStringSchema,
  parentExternalInvocationId: optionalNonEmptyStringSchema,
  externalAgentId: optionalNonEmptyStringSchema,
  kind: invocationKindSchema,
  componentKey: nonEmptyStringSchema,
  rawName: optionalNonEmptyStringSchema,
  normalizedName: optionalNonEmptyStringSchema,
  relationship: relationshipSchema,
  invokedAt: wireTimestampSchema.nullable(),
  sequence: z.number().int().nonnegative().max(PR_INT_MAX),
  anchor: anchorSchema,
  providerInvocationId: optionalNonEmptyStringSchema,
  status: attributionStatusSchema,
  evidenceClass: evidenceClassSchema,
  definitionHash: hashSchema.optional(),
  normalizerContractVersion: z
    .number()
    .int()
    .positive()
    .max(PR_INT_MAX)
    .optional(),
  definitionContent: optionalStorableTextSchema,
  definitionFormat: optionalNonEmptyStringSchema,
  sourcePath: optionalNonEmptyStringSchema,
  sourceModifiedAt: wireTimestampSchema.optional(),
  capturedAt: wireTimestampSchema.optional(),
  repositoryFullName: optionalNonEmptyStringSchema,
  repositoryCommit: optionalNonEmptyStringSchema,
  packId: optionalNonEmptyStringSchema,
  branchName: optionalNonEmptyStringSchema,
  model: optionalNonEmptyStringSchema,
  inputTokens: optionalTokenCountSchema,
  outputTokens: optionalTokenCountSchema,
  cacheReadTokens: optionalTokenCountSchema,
  cacheWriteTokens: optionalTokenCountSchema,
  estimatedCost: optionalEstimatedCostSchema,
  footprintTokens: optionalTokenCountSchema,
  usageMeasurement: optionalUsageMeasurementSchema,
  durationMs: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .optional(),
  linesAdded: optionalLineCountSchema,
  linesRemoved: optionalLineCountSchema,
  findingsEmitted: optionalFindingsCountSchema,
  findingsInvalidated: optionalFindingsCountSchema,
  findingsDisposition: optionalFindingsDispositionSchema,
  succeeded: z.boolean().optional(),
  attributionSource: optionalAttributionSourceSchema,
} satisfies Record<keyof AgentComponentInvocationSyncItem, z.ZodTypeAny>;

export const agentComponentInvocationSyncItemFieldsSchema = z
  .object(invocationSyncItemShape)
  .strict();

export const agentComponentInvocationSyncItemSchema =
  agentComponentInvocationSyncItemFieldsSchema.superRefine((item, context) => {
    const definitionBytes = item.definitionContent
      ? textEncoder.encode(item.definitionContent).byteLength
      : 0;
    if (
      definitionBytes > AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES
    ) {
      context.addIssue({
        code: "custom",
        message: "definition_content_too_large",
        path: ["definitionContent"],
      });
    }

    if (
      textEncoder.encode(JSON.stringify(item)).byteLength >
      AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES
    ) {
      context.addIssue({ code: "custom", message: "item_too_large" });
    }

    if (
      !USAGE_BEARING_INVOCATION_KINDS.has(item.kind) &&
      hasAgentComponentInvocationSubagentUsage(item)
    ) {
      context.addIssue({
        code: "custom",
        message: "subagent_usage_requires_subagent_kind",
      });
    }

    refineInvocationLines(item, context);

    if (
      item.succeeded !== undefined &&
      !SUCCESS_BEARING_INVOCATION_KINDS.has(item.kind)
    ) {
      context.addIssue({
        code: "custom",
        message: "succeeded_requires_success_bearing_kind",
        path: ["succeeded"],
      });
    }

    if (
      item.usageMeasurement !== undefined &&
      !hasAgentComponentInvocationTelemetry(item)
    ) {
      context.addIssue({
        code: "custom",
        message: "usage_measurement_requires_telemetry",
        path: ["usageMeasurement"],
      });
    }

    const cannotCarryVersion =
      item.kind === AgentComponentInvocationKind.Tool ||
      item.kind === AgentComponentInvocationKind.Mcp ||
      item.kind === AgentComponentInvocationKind.Orchestration;
    if (cannotCarryVersion) {
      if (
        item.status !== AgentComponentInvocationAttributionStatus.Unresolved
      ) {
        context.addIssue({
          code: "custom",
          message: "non_definition_kind_must_be_unresolved",
          path: ["status"],
        });
      }
      if (
        item.evidenceClass !== AgentComponentInvocationEvidenceClass.None ||
        item.definitionHash !== undefined ||
        item.normalizerContractVersion !== undefined ||
        item.definitionContent !== undefined ||
        item.definitionFormat !== undefined ||
        item.sourcePath !== undefined ||
        item.sourceModifiedAt !== undefined ||
        item.capturedAt !== undefined ||
        item.repositoryCommit !== undefined ||
        item.packId !== undefined
      ) {
        context.addIssue({
          code: "custom",
          message: "non_definition_kind_has_provenance_evidence",
        });
      }
    }

    const findingsIssue = findingsPairIssue(item);
    if (findingsIssue !== null) {
      context.addIssue({
        code: "custom",
        message: findingsIssue.message,
        path: [findingsIssue.key],
      });
    }

    refineFindingsDisposition(item, context);

    if (
      item.status === AgentComponentInvocationAttributionStatus.Matched &&
      (item.definitionHash === undefined ||
        item.normalizerContractVersion === undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "matched_invocation_missing_version",
      });
    }
  });

export const agentComponentInvocationSyncPartSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    externalSessionId: nonEmptyStringSchema,
    externalGenerationId: hashSchema,
    sourceUpdatedAt: wireTimestampSchema,
    dataRevision: z.number().int().nonnegative().max(PR_INT_MAX),
    sourceSequence: z.number().int().nonnegative().max(PR_INT_MAX),
    partIndex: z.number().int().nonnegative(),
    partCount: z
      .number()
      .int()
      .positive()
      .max(AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_PARTS),
    partHash: hashSchema,
    items: z
      .array(agentComponentInvocationSyncItemSchema)
      .max(AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS),
  })
  .strict()
  .superRefine((part, context) => {
    if (part.partIndex >= part.partCount) {
      context.addIssue({
        code: "custom",
        message: "part_index_out_of_range",
        path: ["partIndex"],
      });
    }
    if (part.items.length === 0 && part.partCount !== 1) {
      context.addIssue({
        code: "custom",
        message: "empty_generation_must_have_one_part",
        path: ["items"],
      });
    }
    if (
      part.items.some((item) => item.sourceSessionId !== part.externalSessionId)
    ) {
      context.addIssue({
        code: "custom",
        message: "item_session_mismatch",
        path: ["items"],
      });
    }
    if (
      part.protocolVersion <
      agentComponentInvocationSyncProtocolVersionForItems(part.items)
    ) {
      context.addIssue({
        code: "custom",
        message: "telemetry_requires_protocol_version",
        path: ["protocolVersion"],
      });
    }
    if (
      part.protocolVersion ===
        AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION ||
      agentComponentInvocationSyncUsageProtocolVersionForItems(part.items) >=
        AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION
    ) {
      const unlabelled = unlabelledTelemetryIndex(part.items);
      if (unlabelled !== -1) {
        context.addIssue({
          code: "custom",
          message: "telemetry_requires_usage_measurement",
          path: ["items", unlabelled, "usageMeasurement"],
        });
      }
    }
    const invocationIds = new Set(
      part.items.map((item) => item.externalInvocationId)
    );
    if (invocationIds.size !== part.items.length) {
      context.addIssue({
        code: "custom",
        message: "duplicate_invocation_id_in_part",
        path: ["items"],
      });
    }
    if (
      textEncoder.encode(JSON.stringify(part)).byteLength >
      AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES
    ) {
      context.addIssue({ code: "custom", message: "part_too_large" });
    }
  });

export const agentComponentInvocationSyncBatchSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    parts: z.array(agentComponentInvocationSyncPartSchema).length(1),
  })
  .strict()
  .superRefine((batch, context) => {
    if (
      batch.parts.some((part) => part.protocolVersion !== batch.protocolVersion)
    ) {
      context.addIssue({
        code: "custom",
        message: "batch_part_protocol_version_mismatch",
        path: ["protocolVersion"],
      });
    }
    if (
      textEncoder.encode(JSON.stringify(batch)).byteLength >
      AGENT_COMPONENT_INVOCATION_SYNC_MAX_BATCH_BYTES
    ) {
      context.addIssue({ code: "custom", message: "batch_too_large" });
    }
  });

export type ParsedAgentComponentInvocationSyncBatch = z.infer<
  typeof agentComponentInvocationSyncBatchSchema
>;

export function supportedProtocolVersionAsParsed(
  version: AgentComponentInvocationSyncProtocolVersion
): ParsedAgentComponentInvocationSyncBatch["parts"][number]["protocolVersion"] {
  return version;
}

export function canonicalizeAgentComponentInvocationSyncItem(
  item: AgentComponentInvocationSyncItem
): AgentComponentInvocationSyncItem {
  const parsed = agentComponentInvocationSyncItemSchema.safeParse(item);
  return parsed.success ? parsed.data : item;
}

export function canonicalizeAgentComponentInvocationSyncString(
  value: string
): string {
  const parsed = nonEmptyStringSchema.safeParse(value);
  return parsed.success ? parsed.data : value;
}

function unlabelledTelemetryIndex(
  items: readonly Partial<AgentComponentInvocationSyncItem>[]
): number {
  return items.findIndex(
    (item) =>
      item.usageMeasurement === undefined &&
      hasAgentComponentInvocationTelemetry(item)
  );
}

function findingsPairIssue(
  item: Partial<AgentComponentInvocationSyncItem>
): { key: "findingsEmitted" | "findingsInvalidated"; message: string } | null {
  const { findingsEmitted, findingsInvalidated } = item;
  if (findingsEmitted === undefined && findingsInvalidated === undefined) {
    return null;
  }
  if (findingsEmitted === undefined) {
    return {
      key: "findingsEmitted",
      message: "findings_pair_incomplete",
    };
  }
  if (findingsInvalidated === undefined) {
    return {
      key: "findingsInvalidated",
      message: "findings_pair_incomplete",
    };
  }
  if (
    !isAgentComponentFindingsStoredFunnel({
      findingsEmitted,
      findingsInvalidated,
    })
  ) {
    return {
      key: "findingsInvalidated",
      message: "findings_invalidated_exceeds_emitted",
    };
  }
  return null;
}

function refineFindingsDisposition(
  item: {
    findingsEmitted?: number;
    findingsDisposition?: AgentComponentFindingsIngestDisposition;
  },
  context: z.RefinementCtx
): void {
  if (item.findingsDisposition === undefined) {
    return;
  }
  if (
    !isAgentComponentFindingsDispositionConsistentWithFunnel(
      item.findingsDisposition,
      item.findingsEmitted !== undefined
    )
  ) {
    context.addIssue({
      code: "custom",
      message: "findings_disposition_contradicts_funnel",
      path: ["findingsDisposition"],
    });
  }
}

function refineInvocationLines(
  item: {
    kind: AgentComponentInvocationKind;
    linesAdded?: number;
    linesRemoved?: number;
  },
  context: z.RefinementCtx
): void {
  if (
    !LINE_BEARING_INVOCATION_KINDS.has(item.kind) &&
    hasAgentComponentInvocationLines(item)
  ) {
    context.addIssue({
      code: "custom",
      message: "lines_require_line_bearing_kind",
    });
  }
  if ((item.linesAdded === undefined) !== (item.linesRemoved === undefined)) {
    context.addIssue({
      code: "custom",
      message: "lines_require_both_halves",
    });
  }
}
