import type {
  AgentSessionUsageByModel,
  AgentSessionUsageByUser,
} from "@repo/api/src/types/agent-session";
import type { AgentSessionRepositoryBreakdown } from "@repo/api/src/types/agent-session-usage-breakdown";
import type { BasicUser } from "@repo/api/src/types/user";
import { toNumber } from "@/lib/prisma-number";
import { displayUserName } from "@/lib/user-display-name";

type PrismaNumeric = Parameters<typeof toNumber>[0];

type CountAndTokenSums = {
  _count: { _all: number };
  _sum: {
    inputTokens: PrismaNumeric;
    outputTokens: PrismaNumeric;
    cacheReadTokens?: PrismaNumeric;
    cacheWriteTokens?: PrismaNumeric;
    estimatedCost: PrismaNumeric;
  };
};

type ByUserGroup = CountAndTokenSums & { userId: string | null };
type ByModelGroup = CountAndTokenSums & { model: string };
type ByHarnessGroup = CountAndTokenSums & { harness: string };
type ByRepositoryGroup = {
  repositoryFullName: string | null;
  _count: { _all: number };
  _sum: {
    inputTokens: PrismaNumeric;
    outputTokens: PrismaNumeric;
    estimatedCost: PrismaNumeric;
    errorCount?: number | null;
  };
};

export function buildUsageByUser(
  groups: readonly ByUserGroup[],
  usersById: ReadonlyMap<string, BasicUser>
): AgentSessionUsageByUser[] {
  return groups
    .map((group) => {
      const user = group.userId ? usersById.get(group.userId) : null;
      if (!user) {
        return null;
      }
      return {
        userId: user.id,
        userName: displayUserName(user),
        userEmail: user.email,
        userAvatarUrl: user.avatarUrl,
        sessionCount: group._count._all,
        inputTokens: toNumber(group._sum.inputTokens),
        outputTokens: toNumber(group._sum.outputTokens),
        cacheReadTokens: toNumber(group._sum.cacheReadTokens),
        cacheWriteTokens: toNumber(group._sum.cacheWriteTokens),
        estimatedCost: toNumber(group._sum.estimatedCost),
      };
    })
    .filter((value): value is AgentSessionUsageByUser => value != null)
    .sort(
      (left, right) =>
        right.sessionCount - left.sessionCount ||
        left.userId.localeCompare(right.userId)
    );
}

/**
 * The COST lens by model — spans every model a session used, including subagent
 * models, and is sorted by spend because that is the question it answers.
 * Deliberately NOT the Model facet: that is `buildModelFilterOptions`, keyed to
 * the primary displayed model so the facet can never offer a value the table's
 * Model column cannot show (FEA-4303).
 *
 * ISS-14688: `model` breaks cost ties, as ISS-10851's siblings do — it is the
 * row's own dimension value, already unique per row in a `groupBy`.
 */
export function buildUsageByModel(
  groups: readonly ByModelGroup[]
): AgentSessionUsageByModel[] {
  return groups
    .map((group) => ({
      model: group.model,
      sessionCount: group._count._all,
      inputTokens: toNumber(group._sum.inputTokens),
      outputTokens: toNumber(group._sum.outputTokens),
      cacheReadTokens: toNumber(group._sum.cacheReadTokens),
      cacheWriteTokens: toNumber(group._sum.cacheWriteTokens),
      estimatedCost: toNumber(group._sum.estimatedCost),
    }))
    .sort(
      (left, right) =>
        right.estimatedCost - left.estimatedCost ||
        left.model.localeCompare(right.model)
    );
}

export function buildUsageByHarness(groups: readonly ByHarnessGroup[]) {
  return groups
    .map((group) => ({
      harness: group.harness,
      sessionCount: group._count._all,
      inputTokens: toNumber(group._sum.inputTokens),
      outputTokens: toNumber(group._sum.outputTokens),
      cacheReadTokens: toNumber(group._sum.cacheReadTokens),
      cacheWriteTokens: toNumber(group._sum.cacheWriteTokens),
      estimatedCost: toNumber(group._sum.estimatedCost),
    }))
    .sort(
      (left, right) =>
        right.sessionCount - left.sessionCount ||
        left.harness.localeCompare(right.harness)
    );
}

export function buildUsageByRepository(
  groups: readonly ByRepositoryGroup[] | undefined
): AgentSessionRepositoryBreakdown[] {
  return (groups ?? [])
    .filter(
      (group): group is ByRepositoryGroup & { repositoryFullName: string } =>
        group.repositoryFullName != null
    )
    .map((group) => ({
      repositoryFullName: group.repositoryFullName,
      sessionCount: group._count._all,
      inputTokens: toNumber(group._sum.inputTokens),
      outputTokens: toNumber(group._sum.outputTokens),
      estimatedCost: toNumber(group._sum.estimatedCost),
      errorCount: group._sum.errorCount ?? 0,
    }))
    .sort(
      (left, right) =>
        right.sessionCount - left.sessionCount ||
        left.repositoryFullName.localeCompare(right.repositoryFullName)
    );
}
