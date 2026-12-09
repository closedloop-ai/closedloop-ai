import { isSubstantiveSession } from "@repo/api/src/agent-session-filters";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";

export function syncedSessionIsSubstantive(
  session: SyncedAgentSession
): boolean {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  for (const usage of session.tokenUsageByModel) {
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    cacheReadTokens += usage.cacheReadTokens;
    cacheWriteTokens += usage.cacheWriteTokens;
  }
  let toolUseCount = 0;
  for (const event of session.events) {
    if (event.toolName) {
      toolUseCount += 1;
    }
  }
  return isSubstantiveSession({
    turns: session.turns ?? null,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    toolUseCount,
    componentInvocationCount: session.componentInvocationCount ?? null,
  });
}
