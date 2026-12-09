import { type AgentSessionUsageRollup, withDb } from "@repo/database";
import { toNumber } from "@/lib/prisma-number";

export type AgentSessionUsageRollupView = {
  startedAt: Date | null;
  startedDay: string | null;
  status: string | null;
  harness: string | null;
  isHuman: boolean;
  humanTurns: number;
  agentTurns: number;
  eventCount: number;
  toolInvocations: number;
  errorEvents: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
  runtimeMs: number | null;
  rollupUpdatedAt: Date | null;
};

export async function readSessionUsageRollup(input: {
  organizationId: string;
  sessionArtifactId: string;
}): Promise<AgentSessionUsageRollupView | null> {
  const row = await withDb((db) =>
    db.agentSessionUsageRollup.findFirst({
      where: {
        artifactId: input.sessionArtifactId,
        session: { artifact: { organizationId: input.organizationId } },
      },
      select: AGENT_SESSION_USAGE_ROLLUP_SELECT,
    })
  );
  if (!row) {
    return null;
  }
  return {
    startedAt: row.startedAt,
    startedDay: row.startedDay,
    status: row.status,
    harness: row.harness,
    isHuman: row.isHuman,
    humanTurns: row.humanTurns,
    agentTurns: row.agentTurns,
    eventCount: row.eventCount,
    toolInvocations: row.toolInvocations,
    errorEvents: row.errorEvents,
    inputTokens: toNumber(row.inputTokens),
    outputTokens: toNumber(row.outputTokens),
    cacheReadTokens: toNumber(row.cacheReadTokens),
    cacheWriteTokens: toNumber(row.cacheWriteTokens),
    estimatedCostUsd: toNumber(row.estimatedCost),
    runtimeMs: row.runtimeMs == null ? null : Number(row.runtimeMs),
    rollupUpdatedAt: row.rollupUpdatedAt,
  };
}

type AgentSessionUsageRollupRow = Pick<
  AgentSessionUsageRollup,
  | "startedAt"
  | "startedDay"
  | "status"
  | "harness"
  | "isHuman"
  | "humanTurns"
  | "agentTurns"
  | "eventCount"
  | "toolInvocations"
  | "errorEvents"
  | "inputTokens"
  | "outputTokens"
  | "cacheReadTokens"
  | "cacheWriteTokens"
  | "estimatedCost"
  | "runtimeMs"
  | "rollupUpdatedAt"
>;

const AGENT_SESSION_USAGE_ROLLUP_SELECT = {
  startedAt: true,
  startedDay: true,
  status: true,
  harness: true,
  isHuman: true,
  humanTurns: true,
  agentTurns: true,
  eventCount: true,
  toolInvocations: true,
  errorEvents: true,
  inputTokens: true,
  outputTokens: true,
  cacheReadTokens: true,
  cacheWriteTokens: true,
  estimatedCost: true,
  runtimeMs: true,
  rollupUpdatedAt: true,
} satisfies Record<keyof AgentSessionUsageRollupRow, true>;
