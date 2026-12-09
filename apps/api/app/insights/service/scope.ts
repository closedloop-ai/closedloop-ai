import { InsightsScope } from "@repo/api/src/types/insights";
import { Prisma } from "@repo/database";

export type InsightsScopeContext = {
  organizationId: string;
  userId: string;
  clerkUserId?: string | null;
  scope: InsightsScope;
  teamId?: string;
  timeZone?: string;
};

export type ArtifactScopeWhere = Prisma.ArtifactWhereInput;

export function isOrgScope(ctx: InsightsScopeContext): boolean {
  return ctx.scope === InsightsScope.Org;
}

export function artifactScope(ctx: InsightsScopeContext): ArtifactScopeWhere {
  if (ctx.scope === InsightsScope.Me) {
    return { organizationId: ctx.organizationId, createdById: ctx.userId };
  }
  if (ctx.scope === InsightsScope.Team && !ctx.teamId) {
    return { organizationId: ctx.organizationId, id: { in: [] } };
  }
  if (ctx.scope === InsightsScope.Team && ctx.teamId) {
    return {
      organizationId: ctx.organizationId,
      createdBy: {
        teamMemberships: {
          some: {
            teamId: ctx.teamId,
          },
        },
      },
    };
  }
  return { organizationId: ctx.organizationId };
}

export function sessionScope(
  ctx: InsightsScopeContext
): Prisma.SessionDetailWhereInput {
  const artifact: Prisma.ArtifactWhereInput = {
    organizationId: ctx.organizationId,
  };
  if (ctx.scope === InsightsScope.Me) {
    return { artifact: { is: { ...artifact, createdById: ctx.userId } } };
  }
  if (ctx.scope === InsightsScope.Team && !ctx.teamId) {
    return { artifact: { is: artifact }, artifactId: { in: [] } };
  }
  if (ctx.scope === InsightsScope.Team && ctx.teamId) {
    return {
      artifact: {
        is: {
          ...artifact,
          createdBy: {
            is: {
              teamMemberships: {
                some: {
                  teamId: ctx.teamId,
                },
              },
            },
          },
        },
      },
    };
  }
  return { artifact: { is: artifact } };
}

export function sessionScopeSql(ctx: InsightsScopeContext): Prisma.Sql {
  const org = Prisma.sql`a.organization_id = ${ctx.organizationId}::uuid`;
  if (ctx.scope === InsightsScope.Me) {
    return Prisma.sql`${org} AND a.created_by_id = ${ctx.userId}::uuid`;
  }
  if (ctx.scope === InsightsScope.Team && !ctx.teamId) {
    return Prisma.sql`false`;
  }
  if (ctx.scope === InsightsScope.Team && ctx.teamId) {
    return Prisma.sql`${org} AND EXISTS (
      SELECT 1 FROM team_members tm
      WHERE tm.user_id = a.created_by_id AND tm.team_id = ${ctx.teamId}::uuid
    )`;
  }
  return org;
}
