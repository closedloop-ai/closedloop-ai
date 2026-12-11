import {
  MAX_CANDIDATE_REQUEST_KEYS,
  ToolResultState,
} from "@repo/api/src/types/operation-claims";
import { parsePullRequestNumber } from "@repo/api/src/types/session-artifact-link";
import {
  tokenCostSummarySchema,
  tokenEventTransportIdSchema,
  tokenSourceIdentitySchema,
} from "@repo/api/src/types/token-cost-provenance";
import type { HarnessLaunchAttribution } from "@repo/lib/harness/launch-attribution";
import {
  LaunchThreadSource,
  MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS,
} from "@repo/lib/harness/launch-attribution";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import {
  safeStorageCountSchema,
  safeStorageOrdinalSchema,
} from "@repo/lib/harness/safe-counts";
import type { ClosedloopResultFacts } from "@repo/lib/harness/tool-result-facts";
import { protoSafeRecord } from "@repo/lib/security/proto-safe-record";
import { z } from "zod";
import { safeStorageTokenCountSchema } from "../../cost/token-counts.js";
import {
  type ClaudeDesktopOrigin,
  type CodexProtocolSupport,
  type CodexRateLimits,
  type CodexRateLimitWindow,
  type NormalizedApiError,
  type NormalizedCodexTokenSnapshot,
  type NormalizedComponentUsage,
  NormalizedDefinitionKind,
  type NormalizedDefinitionSnapshot,
  type NormalizedHookUse,
  type NormalizedMessage,
  type NormalizedPlan,
  type NormalizedSession,
  type NormalizedSkillUse,
  type NormalizedSlashCommand,
  type NormalizedSubagent,
  type NormalizedTokenRecord,
  type NormalizedTokenSeriesTruncation,
  type NormalizedToolResultError,
  type NormalizedToolUse,
} from "../types.js";
import {
  HistoricalParseWorkerLimits,
  isBoundedUnknownValue,
} from "./historical-parse-worker-limits-and-clamping.js";

const MAX_SESSION_ARRAY_ITEMS =
  HistoricalParseWorkerLimits.maxSessionArrayItems;
const MAX_UNKNOWN_OBJECT_KEYS =
  HistoricalParseWorkerLimits.maxUnknownObjectKeys;
const MAX_SHORT_TEXT_LENGTH = HistoricalParseWorkerLimits.maxShortTextLength;
const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;

export const cacheWriteTtlSchema = z.object({
  fiveM: z.number().int().nonnegative(),
  oneH: z.number().int().nonnegative(),
});

export const historicalWorkerTokenRecordSchema = z
  .object({
    timestamp: z.string().max(MAX_SHORT_TEXT_LENGTH),
    model: z.string().max(MAX_SHORT_TEXT_LENGTH),
    input: safeStorageTokenCountSchema,
    output: safeStorageTokenCountSchema,
    cacheRead: safeStorageTokenCountSchema,
    cacheWrite: safeStorageTokenCountSchema,
    cacheWriteTtl: cacheWriteTtlSchema.optional(),
    inferred: z.boolean().optional(),
    subagentId: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    transportId: tokenEventTransportIdSchema.optional(),
    sourceIdentity: tokenSourceIdentitySchema.optional(),
    costSummary: tokenCostSummarySchema.optional(),
  })
  .strict();

export const nullableShortTextSchema = z
  .string()
  .max(MAX_SHORT_TEXT_LENGTH)
  .nullable();
const optionalNullableShortTextSchema = nullableShortTextSchema.optional();
const tokenCountsSchema = z.object({
  input: safeStorageTokenCountSchema,
  output: safeStorageTokenCountSchema,
  cacheRead: safeStorageTokenCountSchema,
  cacheWrite: safeStorageTokenCountSchema,
  cacheWriteTtl: cacheWriteTtlSchema.optional(),
  inferred: z.boolean().optional(),
});
const messageTokenCountsSchema = z.object({
  input: safeStorageTokenCountSchema,
  output: safeStorageTokenCountSchema,
  cacheRead: safeStorageTokenCountSchema.optional(),
  cacheWrite: safeStorageTokenCountSchema.optional(),
});
const boundedUnknownValueSchema = z.custom<unknown>((value) =>
  isBoundedUnknownValue(value, 0)
);

const definitionSnapshotSchema = z
  .object({
    kind: z.enum([
      NormalizedDefinitionKind.Command,
      NormalizedDefinitionKind.Skill,
      NormalizedDefinitionKind.Subagent,
    ]),
    rawName: z.string().max(MAX_SHORT_TEXT_LENGTH),
    normalizedName: z.string().max(MAX_SHORT_TEXT_LENGTH),
    content: z.string().max(MAX_LONG_TEXT_LENGTH),
    capturedAt: nullableShortTextSchema,
  })
  .strict();

const closedloopResultFactsSchema = z
  .object({
    isError: z.boolean(),
    operationReceipt: z
      .object({
        operationId: z.string().max(MAX_SHORT_TEXT_LENGTH),
        outcome: z.string().max(MAX_SHORT_TEXT_LENGTH),
      })
      .strict()
      .optional(),
    primaryEntity: z
      .object({
        id: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
        slug: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
        version: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .optional(),
      })
      .strict()
      .optional(),
    nestedSlugs: z.array(z.string().max(MAX_SHORT_TEXT_LENGTH)),
  })
  .strict();
const toolUseSchema = z
  .object({
    name: z.string().max(MAX_SHORT_TEXT_LENGTH),
    rawName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    normalizedName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    kind: z.enum(["builtin", "harness", "mcp"]).optional(),
    timestamp: nullableShortTextSchema,
    input: boundedUnknownValueSchema.optional(),
    output: boundedUnknownValueSchema.optional(),
    isError: z.boolean().optional(),
    mcpServer: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    mcpMethod: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    mcpNamespace: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    skillName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    diffDelta: z
      .object({
        add: z.number(),
        del: z.number(),
      })
      .optional(),
    id: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    providerToolUseId: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    requestKey: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    candidateRequestKeys: z
      .array(z.string().max(MAX_SHORT_TEXT_LENGTH))
      .max(MAX_CANDIDATE_REQUEST_KEYS)
      .optional(),
    requestUnresolved: z.literal(true).optional(),
    definitionSnapshot: definitionSnapshotSchema.optional(),
    resultTimestamp: optionalNullableShortTextSchema,
    gitBranch: optionalNullableShortTextSchema,
    subagentId: optionalNullableShortTextSchema,
    outputFootprintTokens: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    resultState: z.enum(ToolResultState).optional(),
    closedloopResultFacts: closedloopResultFactsSchema.optional(),
    shellOperationIds: z
      .array(z.string().max(MAX_SHORT_TEXT_LENGTH))
      .optional(),
  })
  .strict();
const apiErrorSchema = z
  .object({
    type: optionalNullableShortTextSchema,
    message: z.string().max(MAX_LONG_TEXT_LENGTH).nullable().optional(),
    timestamp: nullableShortTextSchema,
  })
  .strict();
const toolResultErrorSchema = z
  .object({
    content: z.string().max(MAX_LONG_TEXT_LENGTH).nullable().optional(),
    timestamp: nullableShortTextSchema,
  })
  .strict();
const turnDurationSchema = z.object({
  durationMs: z.number(),
  timestamp: nullableShortTextSchema,
});
const messageSchema = z
  .object({
    role: z.union([
      z.literal("human"),
      z.literal("assistant"),
      z.literal("system"),
    ]),
    timestamp: nullableShortTextSchema,
    text: z.string().max(MAX_LONG_TEXT_LENGTH).nullable(),
    model: optionalNullableShortTextSchema,
    tokens: messageTokenCountsSchema.optional(),
    isThinking: z.boolean().optional(),
    isSynthetic: z.boolean().optional(),
    isForkReplayed: z.boolean().optional(),
  })
  .strict();
const tokenRecordSchema = historicalWorkerTokenRecordSchema;
const codexTokenCountsSchema = tokenCountsSchema.omit({ inferred: true });
const codexLastTokenUsageSchema = z
  .object({
    timestamp: nullableShortTextSchema,
    model: z.string().max(MAX_SHORT_TEXT_LENGTH),
    lastTokenUsage: codexTokenCountsSchema,
    derivedDelta: codexTokenCountsSchema,
    drifted: z.boolean(),
  })
  .strict();
const tokenSeriesTruncationSchema = z
  .object({
    droppedRecords: z.number().int().min(1),
    droppedTokens: codexTokenCountsSchema,
  })
  .strict();
assertWorkerSchemaKeysCovered<NormalizedTokenSeriesTruncation>(
  tokenSeriesTruncationSchema.shape
);
type WorktreeEntry = NonNullable<NormalizedSession["worktreeEntries"]>[number];
type WorktreeEntryCreatedArm = Extract<
  WorktreeEntry,
  { originalBranch: string }
>;
type WorktreeEntryEnteredArm = Extract<
  WorktreeEntry,
  { enteredExisting: true }
>;
const worktreeEntryCommonShape = {
  worktreePath: z.string().max(MAX_SHORT_TEXT_LENGTH),
  worktreeName: z.string().max(MAX_SHORT_TEXT_LENGTH),
  worktreeBranch: z.string().max(MAX_SHORT_TEXT_LENGTH),
  originalCwd: z.string().max(MAX_SHORT_TEXT_LENGTH),
  preEnterOriginalCwd: z.string().max(MAX_SHORT_TEXT_LENGTH),
};
const worktreeEntrySchema = z.union([
  z
    .object({
      ...worktreeEntryCommonShape,
      originalBranch: z.string().max(MAX_SHORT_TEXT_LENGTH),
      originalHeadCommit: z.string().max(MAX_SHORT_TEXT_LENGTH),
    } satisfies Record<keyof WorktreeEntryCreatedArm, z.ZodTypeAny>)
    .strict(),
  z
    .object({
      ...worktreeEntryCommonShape,
      enteredExisting: z.literal(true),
    } satisfies Record<keyof WorktreeEntryEnteredArm, z.ZodTypeAny>)
    .strict(),
]);

const subagentSchema = z
  .object({
    id: z.string().min(1).max(MAX_SHORT_TEXT_LENGTH),
    parentId: optionalNullableShortTextSchema,
    childSessionId: optionalNullableShortTextSchema,
    name: z.string().max(MAX_SHORT_TEXT_LENGTH),
    rawName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    normalizedName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    type: optionalNullableShortTextSchema,
    task: z.string().max(MAX_LONG_TEXT_LENGTH).nullable().optional(),
    startedAt: optionalNullableShortTextSchema,
    endedAt: optionalNullableShortTextSchema,
    status: optionalNullableShortTextSchema,
    nativeSubagentId: optionalNullableShortTextSchema,
    toolUses: z.array(toolUseSchema).max(MAX_SESSION_ARRAY_ITEMS).optional(),
    tokensByModel: protoSafeRecord(
      z.string().max(MAX_SHORT_TEXT_LENGTH),
      tokenCountsSchema
    ).optional(),
    tokenSeries: z
      .array(tokenRecordSchema)
      .max(MAX_SESSION_ARRAY_ITEMS)
      .optional(),
    definitionSnapshot: definitionSnapshotSchema.optional(),
    metadata: protoSafeRecord(
      z.string().max(MAX_SHORT_TEXT_LENGTH),
      boundedUnknownValueSchema
    )
      .refine(
        (record) => Object.keys(record).length <= MAX_UNKNOWN_OBJECT_KEYS,
        {
          message: `subagent metadata must have at most ${MAX_UNKNOWN_OBJECT_KEYS} entries`,
        }
      )
      .optional(),
  })
  .strict();
const componentUsageSchema = z
  .object({
    model: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    inputTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    outputTokens: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    cacheReadTokens: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    cacheWriteTokens: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    cacheWriteTtl: cacheWriteTtlSchema.optional(),
  })
  .strict();
const slashCommandSchema = z
  .object({
    name: z.string().max(MAX_SHORT_TEXT_LENGTH),
    timestamp: z.string().max(MAX_SHORT_TEXT_LENGTH),
    userTurnId: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    rawName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    normalizedName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    definitionSnapshot: definitionSnapshotSchema.optional(),
    usage: componentUsageSchema.optional(),
  })
  .strict();
const skillUseSchema = z
  .object({
    name: z.string().max(MAX_SHORT_TEXT_LENGTH),
    rawName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    normalizedName: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    timestamp: nullableShortTextSchema,
    subagentId: optionalNullableShortTextSchema,
    providerToolUseId: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
    definitionSnapshot: definitionSnapshotSchema.optional(),
    usage: componentUsageSchema.optional(),
  })
  .strict();
const hookUseSchema = z
  .object({
    name: z.string().max(MAX_SHORT_TEXT_LENGTH),
    event: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    command: z.string().max(MAX_LONG_TEXT_LENGTH).nullable(),
    succeeded: z.boolean(),
    timestamp: nullableShortTextSchema,
    stdoutFootprintTokens: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
  })
  .strict();
assertWorkerSchemaKeysCovered<NormalizedDefinitionSnapshot>(
  definitionSnapshotSchema.shape
);
assertWorkerSchemaKeysCovered<NormalizedToolUse>(toolUseSchema.shape);
assertWorkerSchemaKeysCovered<ClosedloopResultFacts>(
  closedloopResultFactsSchema.shape
);
assertWorkerSchemaKeysCovered<NormalizedTokenRecord>(tokenRecordSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedSubagent>(subagentSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedComponentUsage>(
  componentUsageSchema.shape
);
assertWorkerSchemaKeysCovered<NormalizedSlashCommand>(slashCommandSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedSkillUse>(skillUseSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedHookUse>(hookUseSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedApiError>(apiErrorSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedToolResultError>(
  toolResultErrorSchema.shape
);
assertWorkerSchemaKeysCovered<NormalizedMessage>(messageSchema.shape);
assertWorkerSchemaKeysCovered<NormalizedCodexTokenSnapshot>(
  codexLastTokenUsageSchema.shape
);
const planSchema = z
  .object({
    source: optionalNullableShortTextSchema,
    content: z.string().max(MAX_LONG_TEXT_LENGTH).nullable().optional(),
    timestamp: nullableShortTextSchema,
  })
  .strict();
assertWorkerSchemaKeysCovered<NormalizedPlan>(planSchema.shape);
const artifactPrRefSchema = z.object({
  number: z.string().max(MAX_SHORT_TEXT_LENGTH),
  repo: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
  url: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
});
const prRefSchema = artifactPrRefSchema.extend({
  number: z
    .string()
    .max(MAX_SHORT_TEXT_LENGTH)
    .refine((number) => parsePullRequestNumber(number) !== null),
});
const claudeDesktopOriginSchema = z
  .object({
    sessionId: z.string().max(MAX_SHORT_TEXT_LENGTH),
    title: nullableShortTextSchema,
    scheduledTaskId: nullableShortTextSchema,
    archived: z.boolean(),
  })
  .strict();
const launchAttributionValueSchema = z
  .string()
  .max(MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS);
const harnessLaunchAttributionSchema = z
  .object({
    firstAttributedSkill: launchAttributionValueSchema.optional(),
    observedSkillCount: safeStorageCountSchema.optional(),
    firstAttributedRecordIndex: safeStorageOrdinalSchema.optional(),
    observedRecordCount: safeStorageOrdinalSchema.optional(),
    promptSource: launchAttributionValueSchema.optional(),
    threadSource: z.enum(LaunchThreadSource),
    agentRole: launchAttributionValueSchema.optional(),
    agentNickname: launchAttributionValueSchema.optional(),
    parentThreadId: launchAttributionValueSchema.optional(),
    depth: z.number().int().nonnegative().optional(),
  })
  .strict()
  .superRefine(checkAttributionPositionPair);
assertWorkerSchemaKeysCovered<HarnessLaunchAttribution>(
  harnessLaunchAttributionSchema.shape
);
assertWorkerSchemaKeysCovered<ClaudeDesktopOrigin>(
  claudeDesktopOriginSchema.shape
);
export const parseQualitySchema = z
  .object({
    totalLines: safeStorageCountSchema,
    malformedLines: safeStorageCountSchema,
    truncatedFinalLine: z.boolean(),
    malformedRateLimits: safeStorageCountSchema.optional(),
    malformedPrLinkNumbers: safeStorageCountSchema.optional(),
    unknownRecords: safeStorageCountSchema.optional(),
    orphanedToolOutputs: safeStorageCountSchema.optional(),
    ambiguousToolOutputs: safeStorageCountSchema.optional(),
    childTruncatedFinalLines: safeStorageCountSchema.optional(),
    foldedChildMalformedLines: safeStorageCountSchema.optional(),
    foldedDescendantMalformedLines: safeStorageCountSchema.optional(),
  })
  .strict();

function assertParseQualityKeysCovered(
  _shape: Record<keyof NormalizedParseQuality, z.ZodTypeAny>
): void {}
assertParseQualityKeysCovered(parseQualitySchema.shape);

const codexRateLimitWindowObjectSchema = z
  .object({
    used_percent: z.number().nullable(),
    window_minutes: z.number().nullable(),
    resets_at: z.number().nullable(),
  })
  .strict();
assertWorkerSchemaKeysCovered<CodexRateLimitWindow>(
  codexRateLimitWindowObjectSchema.shape
);
const codexRateLimitWindowSchema = codexRateLimitWindowObjectSchema.nullable();

const codexRateLimitsSchema = z
  .object({
    primary: codexRateLimitWindowSchema,
    secondary: codexRateLimitWindowSchema,
  })
  .strict();
assertWorkerSchemaKeysCovered<CodexRateLimits>(codexRateLimitsSchema.shape);

const codexProtocolSupportSchema = z
  .object({
    referenceRepo: z.string().max(MAX_SHORT_TEXT_LENGTH),
    pinnedCommit: z.string().max(MAX_SHORT_TEXT_LENGTH),
    reviewedOn: z.string().max(MAX_SHORT_TEXT_LENGTH),
    supportedRange: z.string().max(MAX_SHORT_TEXT_LENGTH),
  })
  .strict();
assertWorkerSchemaKeysCovered<CodexProtocolSupport>(
  codexProtocolSupportSchema.shape
);

const normalizedSessionObjectSchema = z
  .object({
    sessionId: z.string().min(1).max(MAX_SHORT_TEXT_LENGTH),
    name: z.string().max(MAX_LONG_TEXT_LENGTH),
    cwd: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    model: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    modelIsFallback: z.boolean().optional(),
    version: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    slug: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    gitBranch: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    startedAt: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    endedAt: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    teams: z.array(boundedUnknownValueSchema).max(MAX_SESSION_ARRAY_ITEMS),
    userMessages: safeStorageCountSchema,
    assistantMessages: safeStorageCountSchema,
    tokensByModel: protoSafeRecord(
      z.string().max(MAX_SHORT_TEXT_LENGTH),
      tokenCountsSchema
    ),
    messageTimestamps: z
      .array(z.string().max(MAX_SHORT_TEXT_LENGTH))
      .max(MAX_SESSION_ARRAY_ITEMS),
    toolUses: z.array(toolUseSchema).max(MAX_SESSION_ARRAY_ITEMS),
    mcpCallEvidence: z
      .array(toolUseSchema)
      .max(MAX_SESSION_ARRAY_ITEMS)
      .optional(),
    subagents: z.array(subagentSchema).max(MAX_SESSION_ARRAY_ITEMS).optional(),
    plans: z.array(planSchema).max(MAX_SESSION_ARRAY_ITEMS).optional(),
    parseQuality: parseQualitySchema.optional(),
    compactions: z
      .array(boundedUnknownValueSchema)
      .max(MAX_SESSION_ARRAY_ITEMS),
    apiErrors: z.array(apiErrorSchema).max(MAX_SESSION_ARRAY_ITEMS),
    fileModifiedAt: z.number().nullable(),
    fileCreatedAt: z.number().optional(),
    turnDurations: z.array(turnDurationSchema).max(MAX_SESSION_ARRAY_ITEMS),
    entrypoint: z.string().max(MAX_SHORT_TEXT_LENGTH),
    permissionMode: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    thinkingBlockCount: safeStorageCountSchema,
    toolResultErrors: z
      .array(toolResultErrorSchema)
      .max(MAX_SESSION_ARRAY_ITEMS),
    usageExtras: z.object({
      service_tiers: z
        .array(boundedUnknownValueSchema)
        .max(MAX_SESSION_ARRAY_ITEMS),
      speeds: z.array(boundedUnknownValueSchema).max(MAX_SESSION_ARRAY_ITEMS),
      inference_geos: z
        .array(boundedUnknownValueSchema)
        .max(MAX_SESSION_ARRAY_ITEMS),
      reasoning_output_tokens: safeStorageCountSchema.default(0),
      web_search_requests: safeStorageCountSchema.default(0),
      efforts: z
        .array(z.string().max(MAX_SHORT_TEXT_LENGTH))
        .max(MAX_SESSION_ARRAY_ITEMS)
        .optional(),
    }),
    messages: z.array(messageSchema).max(MAX_SESSION_ARRAY_ITEMS),
    tokenSeries: z.array(tokenRecordSchema).max(MAX_SESSION_ARRAY_ITEMS),
    codexLastTokenUsage: z
      .array(codexLastTokenUsageSchema)
      .max(MAX_SESSION_ARRAY_ITEMS)
      .optional(),
    diffStats: z
      .object({
        filesChanged: safeStorageCountSchema,
        linesAdded: safeStorageCountSchema,
        linesRemoved: safeStorageCountSchema,
      })
      .nullable(),
    slashCommands: z.array(slashCommandSchema).max(MAX_SESSION_ARRAY_ITEMS),
    skills: z.array(skillUseSchema).max(MAX_SESSION_ARRAY_ITEMS),
    hooks: z.array(hookUseSchema).max(MAX_SESSION_ARRAY_ITEMS).default([]),
    artifacts: z.object({
      prs: z.array(artifactPrRefSchema).max(MAX_SESSION_ARRAY_ITEMS),
      issues: z
        .array(
          z.object({
            key: z.string().max(MAX_SHORT_TEXT_LENGTH),
          })
        )
        .max(MAX_SESSION_ARRAY_ITEMS),
      repo: z.string().max(MAX_SHORT_TEXT_LENGTH).nullable(),
    }),
    prLinks: z.array(prRefSchema).max(MAX_SESSION_ARRAY_ITEMS),
    modelContextWindow: safeStorageCountSchema.optional().nullable(),
    codexRateLimits: codexRateLimitsSchema.nullable().optional(),
    codexForkedFromId: optionalNullableShortTextSchema,
    claudeForkedFromSessionId: optionalNullableShortTextSchema,
    codexProtocolSupport: codexProtocolSupportSchema.optional(),
    endedOnUnrecoveredError: z.boolean().optional(),
    claudeDesktopOrigin: claudeDesktopOriginSchema.optional(),
    harnessLaunchAttribution: harnessLaunchAttributionSchema.optional(),
    tokenSeriesTruncation: tokenSeriesTruncationSchema.optional(),
    payloadClamped: z.literal(true).optional(),
    worktreeEntries: z
      .array(worktreeEntrySchema)
      .max(MAX_SESSION_ARRAY_ITEMS)
      .optional(),
    sessionKind: z.string().max(MAX_SHORT_TEXT_LENGTH).optional(),
  })
  .strict();

type WorkerBoundaryOmittedSessionKeys =
  | "importMode"
  | "invocationDefinitionEvidence";

function assertNormalizedSessionKeysCovered(
  _shape: Record<
    Exclude<keyof NormalizedSession, WorkerBoundaryOmittedSessionKeys>,
    z.ZodTypeAny
  >
): void {}
assertNormalizedSessionKeysCovered(normalizedSessionObjectSchema.shape);

export const normalizedSessionSchema: z.ZodType<NormalizedSession> =
  normalizedSessionObjectSchema;

export function assertWorkerSchemaKeysCovered<T>(
  _shape: { [Key in keyof T]-?: z.ZodTypeAny }
): void {}

function checkAttributionPositionPair(
  facet: {
    firstAttributedRecordIndex?: number;
    observedRecordCount?: number;
  },
  ctx: z.RefinementCtx
): void {
  const { firstAttributedRecordIndex: index, observedRecordCount: count } =
    facet;
  if (index === undefined && count === undefined) {
    return;
  }
  if (index === undefined || count === undefined) {
    ctx.addIssue({
      code: "custom",
      message:
        "firstAttributedRecordIndex and observedRecordCount are a pair: both must be present or both omitted",
      path: [
        index === undefined
          ? "firstAttributedRecordIndex"
          : "observedRecordCount",
      ],
    });
    return;
  }
  if (index > count) {
    ctx.addIssue({
      code: "custom",
      message: `firstAttributedRecordIndex (${index}) cannot exceed observedRecordCount (${count})`,
      path: ["firstAttributedRecordIndex"],
    });
  }
}
