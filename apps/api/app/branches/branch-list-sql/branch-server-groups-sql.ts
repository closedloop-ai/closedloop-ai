import {
  BranchListGroupField,
  type BranchListGrouping,
  type BranchServerPageQuery,
} from "@repo/api/src/types/branch-list-contract";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { Prisma } from "@repo/database";
import {
  branchListAllPassSql,
  branchListFlaggedCtesSql,
} from "./branch-list-filter-sql";

export type BranchListGroupSqlRow = {
  group_key: string | null;
  group_label: string | null;
  subgroup_key: string | null;
  subgroup_label: string | null;
  count: bigint | number;
};

const GROUP_COLUMNS = {
  [BranchListGroupField.Owner]: {
    value: Prisma.sql`flagged.owner_key`,
    label: Prisma.sql`flagged.owner_label`,
  },
  [BranchListGroupField.Repository]: {
    value: Prisma.sql`flagged.repository`,
    label: Prisma.sql`NULL::text`,
  },
  [BranchListGroupField.Status]: {
    value: Prisma.sql`flagged.status`,
    label: Prisma.sql`NULL::text`,
  },
  [BranchListGroupField.Priority]: {
    value: Prisma.sql`flagged.priority::text`,
    label: Prisma.sql`NULL::text`,
  },
} as const satisfies Record<
  BranchListGroupField,
  { value: Prisma.Sql; label: Prisma.Sql }
>;

export function branchServerGroupsSql(
  dims: Prisma.Sql,
  query: BranchServerPageQuery,
  grouping: BranchListGrouping
): Prisma.Sql {
  const primary = GROUP_COLUMNS[grouping.groupBy];
  const secondary =
    grouping.secondaryGroupBy === undefined
      ? { value: Prisma.sql`NULL::text`, label: Prisma.sql`NULL::text` }
      : GROUP_COLUMNS[grouping.secondaryGroupBy];
  return Prisma.sql`
    WITH ${branchListFlaggedCtesSql(dims, query)}
    SELECT
      ${primary.value} AS group_key,
      (array_agg(${primary.label} ORDER BY flagged.row_ord))[1] AS group_label,
      ${secondary.value} AS subgroup_key,
      (array_agg(${secondary.label} ORDER BY flagged.row_ord))[1] AS subgroup_label,
      COUNT(*)::bigint AS count
    FROM flagged
    WHERE ${branchListAllPassSql()}
    GROUP BY 1, 3
  `;
}

export function decodeBranchServerGroupRows(
  rows: readonly BranchListGroupSqlRow[],
  grouping: BranchListGrouping
): { groups: ListGroupHeader[]; total: number } {
  const headers = new Map<string | null, ListGroupHeader>();
  let total = 0;
  for (const row of [...rows].sort(compareGroupRows)) {
    const count = Number(row.count);
    total += count;
    const header = headers.get(row.group_key) ?? {
      key: row.group_key,
      count: 0,
      ...(row.group_label === null ? {} : { label: row.group_label }),
      ...(grouping.secondaryGroupBy === undefined ? {} : { subgroups: [] }),
    };
    header.count += count;
    header.subgroups?.push({
      key: row.subgroup_key,
      count,
      ...(row.subgroup_label === null ? {} : { label: row.subgroup_label }),
    });
    headers.set(row.group_key, header);
  }
  return { groups: [...headers.values()], total };
}

function compareGroupRows(
  left: BranchListGroupSqlRow,
  right: BranchListGroupSqlRow
): number {
  return (
    compareKeys(left.group_key, right.group_key) ||
    compareKeys(left.subgroup_key, right.subgroup_key)
  );
}

function compareKeys(left: string | null, right: string | null): number {
  if (left === right) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }
  return left < right ? -1 : 1;
}
