import { protoSafeRecord } from "@repo/lib/security/proto-safe-record";
import { z } from "zod";

const optionalString = z.string().nullish();
const tokenCount = z.number().int().nonnegative().finite().optional();

export const grokSummarySchema = z.looseObject({
  info: z.looseObject({ id: z.string().min(1), cwd: z.string() }),
  created_at: optionalString,
  updated_at: optionalString,
  last_active_at: optionalString,
  current_model_id: optionalString,
  parent_session_id: optionalString,
  session_kind: optionalString,
  head_branch: optionalString,
});
export type GrokSummary = z.infer<typeof grokSummarySchema>;

const grokUsageRowSchema = z.looseObject({
  inputTokens: tokenCount,
  outputTokens: tokenCount,
  cachedReadTokens: tokenCount,
  cacheCreationTokens: tokenCount,
  reasoningTokens: tokenCount,
  modelCalls: tokenCount,
  usageIsIncomplete: z.boolean().optional(),
});
export type GrokUsageRow = z.infer<typeof grokUsageRowSchema>;

export const grokUsageFileSchema = z.looseObject({
  updatedAt: optionalString,
  session: z
    .looseObject({
      ...grokUsageRowSchema.shape,
      primaryModelId: optionalString,
      modelUsage: protoSafeRecord(z.string(), grokUsageRowSchema).optional(),
    })
    .optional(),
});
export type GrokUsageFile = z.infer<typeof grokUsageFileSchema>;

export const grokUpdateEnvelopeSchema = z.looseObject({
  timestamp: z.number().nonnegative().finite().optional(),
  method: z.string().optional(),
  params: z.looseObject({
    update: z.looseObject({ sessionUpdate: z.string() }).optional(),
  }),
});

export const grokSubagentMetaSchema = z.looseObject({
  subagent_id: z.string().min(1),
  child_session_id: z.string().min(1),
  subagent_type: optionalString,
  description: optionalString,
});
export type GrokSubagentMeta = z.infer<typeof grokSubagentMetaSchema>;
