import { Prisma, withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { ANALYTICS_QUERY_BATCH_SIZE } from "./query-builder";
import {
  type AnalyticsProjectAssignmentRecord,
  type AnalyticsProjectSummaryRecord,
  type AnalyticsSessionRecord,
  analyticsProjectSummarySelect,
  analyticsSessionSelect,
} from "./records";
import type { SessionSummaryCohort } from "./session-summary-cohort";
import { bindParameterChunkSize } from "./write-chunking";

export async function readAnalyticsSessions(
  organizationId: string,
  records: SessionSummaryCohort,
  limiter: LimitFunction
): Promise<AnalyticsSessionRecord[]> {
  const ids = await limiter(() =>
    withDb((db) =>
      db.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT sd.artifact_id AS id
        FROM ${records.fromSql}
        WHERE ${records.whereSql}
        ORDER BY sd.artifact_id ASC
      `)
    )
  );
  const pages = await mapWithDbConcurrency(
    chunksOf(
      ids.map((row) => row.id),
      ANALYTICS_QUERY_BATCH_SIZE
    ),
    (page) =>
      withDb((db) =>
        db.sessionDetail.findMany({
          where: { organizationId, artifactId: { in: page } },
          select: analyticsSessionSelect,
          orderBy: { artifactId: "asc" },
        })
      ),
    limiter
  );
  return pages.flat();
}

export async function readAnalyticsProjectsByArtifactId(
  organizationId: string,
  records: SessionSummaryCohort,
  limiter: LimitFunction
): Promise<Map<string, AnalyticsProjectSummaryRecord>> {
  const assignments = await limiter(() =>
    withDb((db) =>
      db.$queryRaw<AnalyticsProjectAssignmentRecord[]>(Prisma.sql`
        SELECT a.id, a.project_id AS "projectId"
        FROM ${records.fromSql}
        JOIN artifacts a ON a.id = sd.artifact_id
        WHERE ${records.whereSql}
          AND a.organization_id = ${organizationId}::uuid
          AND a.project_id IS NOT NULL
      `)
    )
  );
  const projectIds = [
    ...new Set(
      assignments
        .map((assignment) => assignment.projectId)
        .filter((projectId): projectId is string => projectId !== null)
    ),
  ];
  if (projectIds.length === 0) {
    return new Map();
  }

  const projectPages = await Promise.all(
    chunksOf(projectIds, bindParameterChunkSize(1, 0)).map((chunk) =>
      limiter(() =>
        withDb((db) =>
          db.project.findMany({
            where: { id: { in: chunk } },
            select: analyticsProjectSummarySelect,
          })
        )
      )
    )
  );
  const projectsById = new Map(
    projectPages.flat().map((project) => [project.id, project])
  );

  const projectsByArtifactId = new Map<string, AnalyticsProjectSummaryRecord>();
  for (const assignment of assignments) {
    const project = assignment.projectId
      ? projectsById.get(assignment.projectId)
      : undefined;
    if (project) {
      projectsByArtifactId.set(assignment.id, project);
    }
  }
  return projectsByArtifactId;
}
