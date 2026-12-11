import type {
  BranchListGrouping,
  BranchListGroupsResponse,
} from "@repo/api/src/types/branch-list-contract";
import type { BranchListQuery } from "./branch-list-query";
import { branchListStoredDimensionCteSql } from "./branch-list-sql/branch-list-stored-dimension-sql";
import {
  type BranchListGroupSqlRow,
  branchServerGroupsSql,
  decodeBranchServerGroupRows,
} from "./branch-list-sql/branch-server-groups-sql";
import {
  BranchProductReadWorkload,
  withBranchProductReadSnapshot,
} from "./branch-product-read-snapshot";
import { toBranchServerPageQuery } from "./branch-server-page-query";

export const branchListGroupsService = {
  listGroups(
    organizationId: string,
    list: BranchListQuery,
    grouping: BranchListGrouping
  ): Promise<BranchListGroupsResponse> {
    const evaluationNow = new Date();
    const operationQuery = { ...list, evaluationNow };
    const pageQuery = toBranchServerPageQuery(operationQuery);
    return withBranchProductReadSnapshot(
      organizationId,
      async (db) => {
        const dims = branchListStoredDimensionCteSql(
          organizationId,
          operationQuery,
          evaluationNow,
          pageQuery
        );
        const rows = await db.$queryRaw<BranchListGroupSqlRow[]>(
          branchServerGroupsSql(dims, pageQuery, grouping)
        );
        return {
          ...decodeBranchServerGroupRows(rows, grouping),
          pageInfo: { now: evaluationNow.toISOString() },
        };
      },
      BranchProductReadWorkload.FullCorpus
    );
  },
};
