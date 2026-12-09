import {
  type AssignedTreeSort,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { Prisma } from "@repo/database";
import {
  artifactAssigneeSortJoinSql,
  artifactSortTermsSql,
} from "@/lib/artifact-sort-key-sql";
import { STACK_RANK_ORDER_BY_SQL } from "./artifact-tree-shared";

export function assignedTreeRootOrderBySql(
  sort: AssignedTreeSort | undefined
): Prisma.Sql {
  if (sort === undefined) {
    return STACK_RANK_ORDER_BY_SQL;
  }
  return Prisma.sql`${artifactSortTermsSql(sort.key, sort.direction)}, ${STACK_RANK_ORDER_BY_SQL}`;
}

export function assignedTreeRootSortJoinSql(
  sort: AssignedTreeSort | undefined,
  assigneeGrouped = false
): Prisma.Sql {
  return artifactAssigneeSortJoinSql(
    assigneeGrouped || sort?.key === AssignedTreeSortKey.Assignee
  );
}
