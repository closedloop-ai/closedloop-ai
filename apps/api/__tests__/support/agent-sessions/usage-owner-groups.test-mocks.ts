import { type Mock, vi } from "vitest";
import { z } from "zod";

export type UsageOwnerGroupFixture = {
  userId: string;
  _count: { _all: number };
  _sum: Record<string, number | null>;
};

const OWNER_SUMS_GROUP_BY = "GROUP BY a.assignee_id";

const sqlTextSchema = z.object({ strings: z.array(z.string()) });

export function usageOwnerGroupMocks(
  groups: readonly UsageOwnerGroupFixture[],
  others: { queryRaw?: (sql: unknown) => unknown } = {}
): { queryRaw: Mock<(sql: unknown) => Promise<unknown>> } {
  return {
    queryRaw: vi.fn((sql: unknown) =>
      Promise.resolve(
        isOwnerSumsQuery(sql)
          ? groups.map(toOwnerSumsRow)
          : (others.queryRaw?.(sql) ?? [])
      )
    ),
  };
}

export function isOwnerSumsQuery(sql: unknown): boolean {
  const parsed = sqlTextSchema.safeParse(sql);
  return (
    parsed.success && parsed.data.strings.join("").includes(OWNER_SUMS_GROUP_BY)
  );
}

function toOwnerSumsRow(group: UsageOwnerGroupFixture) {
  return {
    assigneeId: group.userId,
    sessionCount: group._count._all,
    inputTokens: group._sum.inputTokens ?? null,
    outputTokens: group._sum.outputTokens ?? null,
    cacheReadTokens: group._sum.cacheReadTokens ?? null,
    cacheWriteTokens: group._sum.cacheWriteTokens ?? null,
    estimatedCost: group._sum.estimatedCost ?? null,
  };
}
