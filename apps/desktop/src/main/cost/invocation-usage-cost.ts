import { areTokenCountsValid } from "@repo/cost/genai-cost";
import type {
  NormalizedComponentUsage,
  NormalizedTokenRecord,
} from "@repo/lib/harness/types";
import {
  type EstimateTokenCostInput,
  estimateTokenCost,
} from "../../shared/token-cost.js";
import { reportTokenCostPricingMiss } from "./token-cost-pricing-miss.js";

export type InvocationUsageCostInput = {
  usage: NormalizedComponentUsage;
  usageRecords?: readonly NormalizedTokenRecord[];
  invokedAt: string | null;
  sessionId: string;
};

export function areInvocationUsageCountsValid(
  usage: NormalizedComponentUsage
): boolean {
  return areTokenCountsValid({
    model: usage.model ?? "",
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
  });
}

export function invocationEstimatedCostUsd(
  input: InvocationUsageCostInput
): number | null {
  const perRequest = sumPerRequestCostUsd(input);
  if (perRequest !== undefined) {
    return perRequest;
  }
  return foldedCostUsd(input);
}

function sumPerRequestCostUsd(
  input: InvocationUsageCostInput
): number | null | undefined {
  const records = input.usageRecords;
  if (!records || records.length === 0) {
    return undefined;
  }
  if (!recordsReconcileWithUsage(records, input.usage)) {
    return undefined;
  }
  let total = 0;
  for (const record of records) {
    const costInput: EstimateTokenCostInput = {
      model: record.model,
      inputTokens: record.input,
      outputTokens: record.output,
      cacheReadTokens: record.cacheRead,
      cacheWriteTokens: record.cacheWrite,
      ...(record.cacheWriteTtl
        ? { cacheWrite1hTokens: record.cacheWriteTtl.oneH }
        : {}),
      observedAt: record.timestamp,
    };
    const estimate = estimateTokenCost(costInput);
    if (!estimate || estimate.unknownModelFallbackApplied) {
      reportTokenCostPricingMiss(
        costInput,
        "component_invocation",
        input.sessionId
      );
      return null;
    }
    total += estimate.costUsd;
  }
  return total;
}

function recordsReconcileWithUsage(
  records: readonly NormalizedTokenRecord[],
  usage: NormalizedComponentUsage
): boolean {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cacheWriteOneHour = 0;
  for (const record of records) {
    input += record.input;
    output += record.output;
    cacheRead += record.cacheRead;
    cacheWrite += record.cacheWrite;
    cacheWriteOneHour += record.cacheWriteTtl?.oneH ?? 0;
  }
  return (
    input === usage.inputTokens &&
    output === usage.outputTokens &&
    cacheRead === usage.cacheReadTokens &&
    cacheWrite === usage.cacheWriteTokens &&
    cacheWriteOneHour === (usage.cacheWriteTtl?.oneH ?? 0)
  );
}

function foldedCostUsd(input: InvocationUsageCostInput): number | null {
  const { usage } = input;
  if (usage.model === null) {
    return null;
  }
  const costInput = {
    model: usage.model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    ...(usage.cacheWriteTtl
      ? { cacheWrite1hTokens: usage.cacheWriteTtl.oneH }
      : {}),
    observedAt: input.invokedAt,
  };
  const estimate = estimateTokenCost(costInput);
  if (!estimate || estimate.unknownModelFallbackApplied) {
    reportTokenCostPricingMiss(
      costInput,
      "component_invocation",
      input.sessionId
    );
    return null;
  }
  return estimate.costUsd;
}
