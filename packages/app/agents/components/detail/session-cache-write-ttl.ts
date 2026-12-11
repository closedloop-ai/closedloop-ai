import type { SyncedAgentSessionTokenUsage } from "@repo/api/src/types/agent-session";

export type CacheWriteTtlBreakdown = {
  ephemeral5mInputTokens: number;
  ephemeral1hInputTokens: number;
};

export function deriveCacheWriteTtlBreakdown(
  tokenUsageByModel: readonly SyncedAgentSessionTokenUsage[] | undefined
): CacheWriteTtlBreakdown | null {
  if (!tokenUsageByModel) {
    return null;
  }
  let ephemeral5mInputTokens = 0;
  let ephemeral1hInputTokens = 0;
  let reported = false;
  for (const usage of tokenUsageByModel) {
    if (usage.cacheWrite1hTokens == null && usage.cacheWrite5mTokens == null) {
      continue;
    }
    reported = true;
    ephemeral5mInputTokens += nonNegativeTokenCount(usage.cacheWrite5mTokens);
    ephemeral1hInputTokens += nonNegativeTokenCount(usage.cacheWrite1hTokens);
  }
  if (
    !reported ||
    (ephemeral5mInputTokens === 0 && ephemeral1hInputTokens === 0)
  ) {
    return null;
  }
  return { ephemeral5mInputTokens, ephemeral1hInputTokens };
}

function nonNegativeTokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}
