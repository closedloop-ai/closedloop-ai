import "server-only";

import type { Prisma, withDb } from "@repo/database";
import {
  DetailUsageAggregateFailedEvent,
  reportDetailUsageAggregateFailure,
} from "./detail-usage-failure-telemetry";

export type DetailUsageTotals = {
  invocations: number;
  sessionIds: Set<string>;
};

export type UsageIdentityFilter = (
  componentKind: string,
  componentKey: string
) => boolean;

type UsageDb = Parameters<Parameters<typeof withDb>[0]>[0];

export async function fetchDetailUsageTotals(
  db: UsageDb,
  statements: readonly Prisma.AgentComponentSessionUsageWhereInput[],
  context: { organizationId: string; kind: string },
  keep?: UsageIdentityFilter
): Promise<DetailUsageTotals | null> {
  let invocations = 0;
  const sessionIds = new Set<string>();
  try {
    for (const where of statements) {
      invocations += keep
        ? await addKeptStatementTotals(db, where, keep, sessionIds)
        : await addStatementTotals(db, where, sessionIds);
    }
    return { invocations, sessionIds };
  } catch (error) {
    reportDetailUsageAggregateFailure(
      DetailUsageAggregateFailedEvent.Totals,
      context.organizationId,
      {
        error: error instanceof Error ? error.message : String(error),
        kind: context.kind,
        statementCount: statements.length,
      }
    );
    return null;
  }
}

async function addStatementTotals(
  db: UsageDb,
  where: Prisma.AgentComponentSessionUsageWhereInput,
  sessionIds: Set<string>
): Promise<number> {
  const [sum, sessions] = await Promise.all([
    db.agentComponentSessionUsage.aggregate({
      where,
      _sum: { invocationCount: true },
    }),
    db.agentComponentSessionUsage.groupBy({
      by: ["agentSessionId"],
      where,
    }),
  ]);
  for (const group of sessions) {
    sessionIds.add(group.agentSessionId);
  }
  return sum._sum.invocationCount ?? 0;
}

async function addKeptStatementTotals(
  db: UsageDb,
  where: Prisma.AgentComponentSessionUsageWhereInput,
  keep: UsageIdentityFilter,
  sessionIds: Set<string>
): Promise<number> {
  const identities = await db.agentComponentSessionUsage.groupBy({
    by: ["componentKind", "componentKey"],
    where,
    _sum: { invocationCount: true },
  });
  let invocations = 0;
  let rejectedAny = false;
  for (const identity of identities) {
    if (keep(identity.componentKind, identity.componentKey)) {
      invocations += identity._sum.invocationCount ?? 0;
    } else {
      rejectedAny = true;
    }
  }
  if (!rejectedAny) {
    const sessions = await db.agentComponentSessionUsage.groupBy({
      by: ["agentSessionId"],
      where,
    });
    for (const group of sessions) {
      sessionIds.add(group.agentSessionId);
    }
    return invocations;
  }
  const sessionIdentities = await db.agentComponentSessionUsage.groupBy({
    by: ["agentSessionId", "componentKind", "componentKey"],
    where,
  });
  for (const group of sessionIdentities) {
    if (keep(group.componentKind, group.componentKey)) {
      sessionIds.add(group.agentSessionId);
    }
  }
  return invocations;
}
