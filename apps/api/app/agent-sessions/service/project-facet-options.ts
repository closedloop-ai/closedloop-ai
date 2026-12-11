import type { AgentSessionProjectFacetOption } from "@repo/api/src/types/agent-session-facet-options";
import type { Prisma } from "@repo/database";
import { withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { sessionProjectCountsSql } from "./project-link-where";

export async function buildProjectFacetOptions(
  organizationId: string,
  sessionPopulationSql: Prisma.Sql,
  limiter: LimitFunction = createDbFanoutLimiter()
): Promise<AgentSessionProjectFacetOption[]> {
  const projects = await limiter(() =>
    withDb((db) =>
      db.$queryRaw<AgentSessionProjectFacetOption[]>(
        sessionProjectCountsSql(organizationId, sessionPopulationSql)
      )
    )
  );
  return projects.sort(
    (left, right) =>
      right.sessionCount - left.sessionCount ||
      left.projectName.localeCompare(right.projectName) ||
      left.projectId.localeCompare(right.projectId)
  );
}
