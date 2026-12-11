import { z } from "zod";
import { TelemetryAttribute } from "./attributes";
import { boundedText, TelemetryTextMaxLength } from "./schema-primitives";

const MAX_TOKEN_COUNT = 1_000_000_000;

const tokenCount = z.number().int().min(0).max(MAX_TOKEN_COUNT);

const usdCost = z.number().finite().min(0);

export const GenAiOperationName = {
  Chat: "chat",
} as const;

export type GenAiOperationName =
  (typeof GenAiOperationName)[keyof typeof GenAiOperationName];

export const GenAiTelemetrySchema = z
  .object({
    [TelemetryAttribute.GenAiRequestModel]: boundedText(
      TelemetryTextMaxLength.GenAiRequestModel
    ),
    [TelemetryAttribute.GenAiResponseId]: boundedText(
      TelemetryTextMaxLength.GenAiResponseId
    ).optional(),
    [TelemetryAttribute.GenAiUsageInputTokens]: tokenCount.optional(),
    [TelemetryAttribute.GenAiUsageOutputTokens]: tokenCount.optional(),
    [TelemetryAttribute.GenAiUsageCacheCreationInputTokens]:
      tokenCount.optional(),
    [TelemetryAttribute.GenAiUsageCacheReadInputTokens]: tokenCount.optional(),
    [TelemetryAttribute.GenAiCostUsage]: usdCost.optional(),
    [TelemetryAttribute.GenAiOperationName]: z
      .enum(GenAiOperationName)
      .optional(),
  })
  .strict();

export type GenAiTelemetry = z.infer<typeof GenAiTelemetrySchema>;
