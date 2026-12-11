import { Prisma } from "@repo/database";
import {
  type BranchCandidateSnapshot,
  candidateSnapshotFromRawRow,
  type getBranchCandidateSnapshots,
} from "../branch-candidate-read";
import type { BranchListOperationQuery } from "../branch-list-query";
import { toBranchServerPageQuery } from "../branch-server-page-query";
import {
  branchListAllPassSql,
  branchListFlaggedCtesSql,
} from "./branch-list-filter-sql";
import { branchListStoredDimensionCteSql } from "./branch-list-stored-dimension-sql";

export async function readBranchAnalyticsCandidates(
  db: Parameters<typeof getBranchCandidateSnapshots>[0],
  organizationId: string,
  query: BranchListOperationQuery,
  limit?: number
): Promise<BranchCandidateSnapshot[]> {
  const rows = await db.$queryRaw<
    Parameters<typeof candidateSnapshotFromRawRow>[0][]
  >(Prisma.sql`
    ${branchAnalyticsCandidatesSql(organizationId, query)}
    ORDER BY flagged.row_ord
    ${limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit}`}
  `);
  return rows.flatMap(candidateSnapshotFromRawRow);
}

export function branchAnalyticsCandidatesSql(
  organizationId: string,
  query: BranchListOperationQuery
): Prisma.Sql {
  const pageQuery = toBranchServerPageQuery(query);
  return Prisma.sql`
    WITH ${branchListFlaggedCtesSql(
      branchListStoredDimensionCteSql(
        organizationId,
        query,
        query.evaluationNow ?? new Date(),
        pageQuery
      ),
      pageQuery
    )}
    SELECT flagged.id, flagged."repositorySortKey", flagged."branchSortKey",
      flagged."lastActivityAt"
    FROM flagged
    WHERE ${branchListAllPassSql()}`;
}
