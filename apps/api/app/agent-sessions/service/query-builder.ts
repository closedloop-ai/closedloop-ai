import { LinkType } from "@repo/api/src/types/artifact";
import { Prisma } from "@repo/database";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";
import type { AgentSessionUsageQuery } from "../validators";
import type { AgentSessionScope } from "./records";

export const ANALYTICS_QUERY_BATCH_SIZE = 200;

export const SESSION_HAS_PR_WHERE: Prisma.SessionDetailWhereInput = {
  OR: [
    {
      AND: [
        { pullRequests: { not: Prisma.DbNull } },
        { pullRequests: { not: [] } },
      ],
    },
    {
      artifact: {
        is: {
          sourceLinks: {
            some: {
              linkType: LinkType.RelatesTo,
              ...sessionPrLinkKindWhere(SessionPrLinkAudience.Metric),
            },
          },
        },
      },
    },
  ],
};

export const SESSION_IDLE_WHERE: Prisma.SessionDetailWhereInput = {
  AND: [
    { OR: [{ turns: null }, { turns: { lte: 0 } }] },
    { inputTokens: { lte: 0 } },
    { outputTokens: { lte: 0 } },
    { cacheReadTokens: { lte: 0 } },
    { cacheWriteTokens: { lte: 0 } },
    { toolUseCount: { lte: 0 } },
    { componentInvocationCount: { lte: 0 } },
  ],
};

export function buildLastSyncTargetWhere(
  scope: AgentSessionScope,
  filters: AgentSessionUsageQuery
): Prisma.ComputeTargetWhereInput {
  const where: Prisma.ComputeTargetWhereInput = {
    organizationId: scope.organizationId,
    isCloudSentinel: false,
  };

  if (filters.userId) {
    where.userId = filters.userId;
  }
  if (filters.teamId) {
    where.user = {
      is: {
        teamMemberships: {
          some: {
            teamId: filters.teamId,
          },
        },
      },
    };
  }

  return where;
}
