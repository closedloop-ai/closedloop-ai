import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import { Prisma } from "@repo/database";
import { artifactSortTermsSql } from "@/lib/artifact-sort-key-sql";

const DOCUMENT_LIST_SORT_TAIL_SQL = Prisma.sql`a.created_at DESC, a.id DESC`;

export function documentListRowOrderBySql(
  sort: AssignedTreeSort | undefined
): Prisma.Sql {
  return sort === undefined
    ? DOCUMENT_LIST_SORT_TAIL_SQL
    : Prisma.sql`${artifactSortTermsSql(sort.key, sort.direction)}, ${DOCUMENT_LIST_SORT_TAIL_SQL}`;
}
