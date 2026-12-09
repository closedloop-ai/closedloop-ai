import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { createAgentSessionDetailFixture } from "./agent-session-detail-fixtures";

export function createFoldedUsageSessionFixture(
  overrides: Partial<AgentSessionDetail> = {}
) {
  return createAgentSessionDetailFixture({
    cache: 7_994_296_736,
    cacheReadTokens: 7_994_296_736,
    cacheWrite: 238_501_193,
    cacheWriteTokens: 238_501_193,
    estimatedCost: 6229.941_627_15,
    inputTokens: 97_223,
    outputTokens: 27_783_684,
    tokensIn: 97_223,
    tokensOut: 27_783_684,
    turns: 1016,
    ...overrides,
  });
}
