import {
  BranchListFilterFacet,
  BranchListSortDirection,
  BranchListSortKey,
  type BranchServerPageQuery,
} from "@repo/api/src/types/branch-list-contract";
import {
  BRANCH_LIST_DATE_WINDOW_VALUE_SEMANTICS,
  BRANCH_LIST_FILTER_VALUE_SEMANTICS,
  BRANCH_LIST_SORT_VALUE_SEMANTICS,
} from "@repo/api/src/types/branch-list-value-semantics";
import type { BranchStatusOrdering } from "@repo/api/src/types/branch-status-order";
import {
  LIST_QUERY_TEXT_COLLATION,
  ListQueryTextOrdering,
  listQueryWindowBoundMs,
} from "@repo/api/src/types/list-query-ordering-semantics";
import {
  listQueryFoldedRowDisposition,
  listQueryOrdersUnrankedRowFirst,
  listQueryRetainsUnjudgeableRow,
} from "@repo/api/src/types/list-query-value-semantics";
import {
  type PriorityFilterValue,
  splitPriorityFilter,
} from "@repo/api/src/types/priority-filter";
import { PRIORITY_VALUES } from "@repo/api/src/types/search-query";
import { Prisma } from "@repo/database";
import { rankCaseSql } from "@/lib/rank-case-sql";
import { toSqlContainsPattern } from "@/lib/sql-like";

export function branchListTextCollationSql(): Prisma.Sql {
  return Prisma.raw(
    `COLLATE "${LIST_QUERY_TEXT_COLLATION[ListQueryTextOrdering.Collated]}"`
  );
}

export function branchListDateWindowSql(
  query: Pick<BranchServerPageQuery, "endDate" | "startDate">,
  lastActiveAt: Prisma.Sql = Prisma.sql`dims.last_active_at`
): Prisma.Sql {
  if (!(query.startDate || query.endDate)) {
    return Prisma.sql`TRUE`;
  }
  const bounds: Prisma.Sql[] = [];
  if (query.startDate) {
    bounds.push(
      Prisma.sql`${lastActiveAt} >= ${new Date(listQueryWindowBoundMs(query.startDate))}`
    );
  }
  if (query.endDate) {
    bounds.push(
      Prisma.sql`${lastActiveAt} <= ${new Date(listQueryWindowBoundMs(query.endDate))}`
    );
  }
  const bounded = Prisma.sql`(${Prisma.join(bounds, " AND ")})`;
  if (
    !listQueryRetainsUnjudgeableRow(
      listQueryFoldedRowDisposition(BRANCH_LIST_DATE_WINDOW_VALUE_SEMANTICS)
    )
  ) {
    return bounded;
  }
  return Prisma.sql`(
    ${lastActiveAt} IS NULL
    OR ${bounded}
  )`;
}

export function branchListSearchSql(query: BranchServerPageQuery): Prisma.Sql {
  const term = query.search?.trim();
  if (!term) {
    return Prisma.sql`TRUE`;
  }
  return branchListSearchTermSql(term, {
    branchName: Prisma.sql`dims.branch_name`,
    repository: Prisma.sql`dims.repository`,
  });
}

export function branchListFilterFlagsSql(
  query: BranchServerPageQuery
): Prisma.Sql {
  const flags = Object.values(BranchListFilterFacet).map(
    (facet) =>
      Prisma.sql`${branchListFacetPredicateSql(facet, query)} AS ${Prisma.raw(
        branchListPassColumn(facet)
      )}`
  );
  return Prisma.join(flags, ",\n      ");
}

export function branchListPassColumn(facet: BranchListFilterFacet): string {
  return `pass_${facet.replace(UPPERCASE_RUN, "_$1").toLowerCase()}`;
}

export function branchListAllPassSql(): Prisma.Sql {
  return branchListPassSql(undefined);
}

export function branchListPassSql(
  omitted: BranchListFilterFacet | undefined
): Prisma.Sql {
  const columns = Object.values(BranchListFilterFacet)
    .filter((facet) => facet !== omitted)
    .map((facet) => Prisma.raw(`flagged.${branchListPassColumn(facet)}`));
  return Prisma.join(columns, " AND ");
}

export function branchListOrderBySql(
  query: BranchServerPageQuery,
  ordering: BranchStatusOrdering
): Prisma.Sql {
  const direction =
    query.sortDir === BranchListSortDirection.Asc
      ? Prisma.raw("ASC")
      : Prisma.raw("DESC");
  const keys = branchListSortExpressionsSql(query.sortKey, ordering).map(
    (expression) => Prisma.sql`${expression} ${direction}`
  );
  const unrankedDirection = listQueryOrdersUnrankedRowFirst(
    BRANCH_LIST_SORT_VALUE_SEMANTICS[query.sortKey]
  )
    ? Prisma.raw("DESC")
    : Prisma.raw("ASC");
  return Prisma.sql`
    (${branchListSortNullSql(query.sortKey, ordering)}) ${unrankedDirection},
    ${Prisma.join(keys, ",\n    ")},
    flagged.id::text ${branchListTextCollationSql()} ASC
  `;
}

function branchListSortNullSql(
  sortKey: BranchListSortKey,
  ordering: BranchStatusOrdering
): Prisma.Sql {
  const [first] = branchListSortExpressionsSql(sortKey, ordering);
  return Prisma.sql`${first ?? Prisma.sql`NULL`} IS NULL`;
}

function branchListSortExpressionsSql(
  sortKey: BranchListSortKey,
  ordering: BranchStatusOrdering
): Prisma.Sql[] {
  switch (sortKey) {
    case BranchListSortKey.Name:
      return [Prisma.sql`flagged.branch_name ${branchListTextCollationSql()}`];
    case BranchListSortKey.Owner:
      return [Prisma.sql`flagged.owner_label ${branchListTextCollationSql()}`];
    case BranchListSortKey.Sessions:
      return [Prisma.sql`flagged.session_count`];
    case BranchListSortKey.Changes:
      return [Prisma.sql`flagged.loc_change`];
    case BranchListSortKey.Status:
      return [branchListStatusRankSql(ordering)];
    case BranchListSortKey.PullRequest:
      return [
        Prisma.sql`CASE
          WHEN flagged.pull_request_number IS NOT NULL THEN flagged.repository
        END ${branchListTextCollationSql()}`,
        Prisma.sql`flagged.pull_request_number`,
      ];
    case BranchListSortKey.LastActivity:
      return [Prisma.sql`flagged.last_active_at`];
    case BranchListSortKey.Repo:
      return [Prisma.sql`flagged.repository ${branchListTextCollationSql()}`];
    case BranchListSortKey.Priority:
      return [branchListPriorityRankSql()];
    default:
      return unsupportedSortKey(sortKey);
  }
}

function unsupportedSortKey(sortKey: never): Prisma.Sql[] {
  throw new TypeError(`Unsupported Branch list sort key: ${String(sortKey)}`);
}

export function branchListPriorityRankSql(
  priority: Prisma.Sql = Prisma.sql`flagged.priority`
): Prisma.Sql {
  return Prisma.sql`array_position(
    ${textArraySql(PRIORITY_VALUES)},
    ${priority}::text
  )`;
}

export function branchListStatusRankSql(
  ordering: BranchStatusOrdering,
  status: Prisma.Sql = Prisma.sql`flagged.status`
): Prisma.Sql {
  const ranks = new Map<string, number>();
  for (const status of ordering.order) {
    const rank = ordering.rank(status);
    if (rank !== null) {
      ranks.set(status, rank);
    }
  }
  return rankCaseSql(status, ranks, null);
}

function branchListFacetPredicateSql(
  facet: BranchListFilterFacet,
  query: BranchServerPageQuery
): Prisma.Sql {
  switch (facet) {
    case BranchListFilterFacet.Name:
      return includesSql(Prisma.sql`dims.branch_name`, query.names);
    case BranchListFilterFacet.Owner:
      return includesSql(Prisma.sql`dims.owner_key`, query.owners);
    case BranchListFilterFacet.Status:
      return includesSql(Prisma.sql`dims.status`, query.statuses);
    case BranchListFilterFacet.PullRequest:
      return includesSql(
        Prisma.sql`dims.pull_request_presence`,
        query.pullRequests
      );
    case BranchListFilterFacet.LastActive:
      return includesSql(
        Prisma.sql`COALESCE(dims.last_active_range, '')`,
        query.lastActiveRanges
      );
    case BranchListFilterFacet.Repository:
      return includesSql(Prisma.sql`dims.repository`, query.repositories);
    case BranchListFilterFacet.Tags:
      return overlapsSql(Prisma.sql`dims.tag_ids`, query.tags);
    case BranchListFilterFacet.Changes:
      return branchListLocRangeSql(query);
    case BranchListFilterFacet.Priority:
      return branchListPriorityFilterSql(query.priorities);
    default:
      return unsupportedFilterFacet(facet);
  }
}

function unsupportedFilterFacet(facet: never): Prisma.Sql {
  throw new TypeError(`Unsupported Branch list filter facet: ${String(facet)}`);
}

export function branchListLocRangeSql(
  query: Pick<BranchServerPageQuery, "locMax" | "locMin">,
  locChange: Prisma.Sql = Prisma.sql`dims.loc_change`
): Prisma.Sql {
  if (query.locMin === undefined && query.locMax === undefined) {
    return Prisma.sql`TRUE`;
  }
  const bounds: Prisma.Sql[] = [];
  if (query.locMin !== undefined) {
    bounds.push(Prisma.sql`${locChange} >= ${query.locMin}`);
  }
  if (query.locMax !== undefined) {
    bounds.push(Prisma.sql`${locChange} <= ${query.locMax}`);
  }
  const bounded = Prisma.sql`(${Prisma.join(bounds, " AND ")})`;
  if (
    listQueryRetainsUnjudgeableRow(
      listQueryFoldedRowDisposition(
        BRANCH_LIST_FILTER_VALUE_SEMANTICS[BranchListFilterFacet.Changes]
      )
    )
  ) {
    return Prisma.sql`(${locChange} IS NULL OR ${bounded})`;
  }
  return Prisma.sql`(${locChange} IS NOT NULL AND ${bounded})`;
}

function branchListPriorityFilterSql(
  selected: readonly PriorityFilterValue[] | undefined
): Prisma.Sql {
  const { members, includesUnset } = splitPriorityFilter(selected);
  const arms: Prisma.Sql[] = [];
  if (members.length > 0) {
    arms.push(Prisma.sql`dims.priority::text = ANY(${textArraySql(members)})`);
  }
  if (includesUnset) {
    arms.push(Prisma.sql`dims.priority IS NULL`);
  }
  return arms.length === 0
    ? Prisma.sql`TRUE`
    : Prisma.sql`(${Prisma.join(arms, " OR ")})`;
}

function includesSql(
  value: Prisma.Sql,
  selected: readonly string[] | undefined
): Prisma.Sql {
  if (!selected || selected.length === 0) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`${value} = ANY(${textArraySql(selected)})`;
}

function overlapsSql(
  values: Prisma.Sql,
  selected: readonly string[] | undefined
): Prisma.Sql {
  if (!selected || selected.length === 0) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`${values} && ${textArraySql(selected)}`;
}

function textArraySql(values: readonly string[]): Prisma.Sql {
  return Prisma.sql`ARRAY[${Prisma.join(
    values.map((value) => Prisma.sql`${value}`)
  )}]::text[]`;
}

const UPPERCASE_RUN = /([A-Z])/g;

export function branchListFlaggedCtesSql(
  dims: Prisma.Sql,
  query: BranchServerPageQuery
): Prisma.Sql {
  return Prisma.sql`dims AS (
      ${dims}
    ),
    flagged AS (
      SELECT
        dims.*,
        ${branchListFilterFlagsSql(query)}
      FROM dims
      WHERE ${branchListDateWindowSql(query)}
        AND ${branchListSearchSql(query)}
    )`;
}

export function branchListSearchTermSql(
  term: string,
  columns: { branchName: Prisma.Sql; repository: Prisma.Sql }
): Prisma.Sql {
  const pattern = toSqlContainsPattern(term);
  return Prisma.sql`(
    ${columns.branchName} ILIKE ${pattern} ESCAPE '\\'
    OR ${columns.repository} ILIKE ${pattern} ESCAPE '\\'
  )`;
}
