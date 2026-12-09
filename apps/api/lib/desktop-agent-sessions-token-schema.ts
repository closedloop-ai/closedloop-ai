import {
  tokenCostSummarySchema,
  tokenEventTransportIdSchema,
  tokenSourceIdentitySchema,
} from "@repo/api/src/types/token-cost-provenance";
import { z } from "zod";
import {
  isoDateSchema,
  nullableTrimmedStringSchema,
} from "./desktop-agent-sessions-schema-primitives";
import {
  projectKnownTokenCostSummary,
  projectKnownTokenSourceIdentity,
} from "./desktop-agent-sessions-token-provenance-projection";

export const syncedAgentSessionTokenUsageSchema = z
  .object({
    model: z.string().trim().min(1),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cacheReadTokens: z.number().int().nonnegative(),
    cacheWriteTokens: z.number().int().nonnegative(),
    cacheWrite5mTokens: z.number().int().nonnegative().nullish(),
    cacheWrite1hTokens: z.number().int().nonnegative().nullish(),
    estimatedCostUsd: z.number().finite().nonnegative().optional(),
  })
  .superRefine((usage, context) => {
    const fiveMinuteTokens = usage.cacheWrite5mTokens;
    const oneHourTokens = usage.cacheWrite1hTokens;
    const hasFiveMinuteTokens = fiveMinuteTokens != null;
    const hasOneHourTokens = oneHourTokens != null;
    if (hasFiveMinuteTokens !== hasOneHourTokens) {
      context.addIssue({
        code: "custom",
        message: "cache-write TTL fields must be supplied together",
        path: ["cacheWrite5mTokens"],
      });
      return;
    }
    if (
      fiveMinuteTokens != null &&
      oneHourTokens != null &&
      fiveMinuteTokens + oneHourTokens > usage.cacheWriteTokens
    ) {
      context.addIssue({
        code: "custom",
        message: "cache-write TTL subdivision exceeds cacheWriteTokens",
        path: ["cacheWrite5mTokens"],
      });
    }
  });

const TOKEN_EVENT_COST_STORAGE_MAX_USD = 99_999_999.999_999;
const persistedTokenCostSummarySchema = tokenCostSummarySchema.superRefine(
  (summary, context) => {
    if (
      "subtotalUsd" in summary &&
      !isPersistableTokenCost(summary.subtotalUsd)
    ) {
      context.addIssue({
        code: "custom",
        message: "token-event subtotal exceeds cloud storage precision",
        path: ["subtotalUsd"],
      });
    }
    if (!("lanes" in summary) || summary.lanes === undefined) {
      return;
    }
    for (const [index, lane] of summary.lanes.entries()) {
      if (!isPersistableTokenCost(lane.subtotalUsd)) {
        context.addIssue({
          code: "custom",
          message: "token-event lane exceeds cloud storage precision",
          path: ["lanes", index, "subtotalUsd"],
        });
      }
    }
  }
);
export const syncedAgentSessionTokenEventObjectSchema = z.object({
  externalEventId: tokenEventTransportIdSchema,
  agentExternalId: nullableTrimmedStringSchema,
  model: z.string().trim().min(1),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z
    .number()
    .finite()
    .nonnegative()
    .refine(isPersistableTokenCost, {
      message: "token-event cost exceeds cloud storage precision",
    })
    .optional(),
  createdAt: isoDateSchema,
  sourceIdentity: z.preprocess(
    projectKnownTokenSourceIdentity,
    tokenSourceIdentitySchema.optional()
  ),
  costSummary: z.preprocess(
    projectKnownTokenCostSummary,
    persistedTokenCostSummarySchema.optional()
  ),
});
export const syncedAgentSessionTokenEventSchema =
  syncedAgentSessionTokenEventObjectSchema.transform(
    ({ sourceIdentity, costSummary, ...event }) => ({
      ...event,
      ...(sourceIdentity === undefined ? {} : { sourceIdentity }),
      ...(costSummary === undefined ? {} : { costSummary }),
    })
  );

function isPersistableTokenCost(value: number): boolean {
  return Number(value.toFixed(6)) <= TOKEN_EVENT_COST_STORAGE_MAX_USD;
}
