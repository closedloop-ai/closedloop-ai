import type { SyncedAgentSessionTokenUsage } from "./types/agent-session.ts";

function isBilledUsage(usage: SyncedAgentSessionTokenUsage): boolean {
  return (
    usage.inputTokens > 0 ||
    usage.outputTokens > 0 ||
    usage.cacheReadTokens > 0 ||
    usage.cacheWriteTokens > 0 ||
    (usage.estimatedCostUsd ?? 0) > 0
  );
}

export function deriveBilledModels(
  rows: readonly SyncedAgentSessionTokenUsage[]
): string[] {
  const billed = new Set<string>();
  for (const usage of rows) {
    if (usage.model && isBilledUsage(usage)) {
      billed.add(usage.model);
    }
  }
  return [...billed];
}
