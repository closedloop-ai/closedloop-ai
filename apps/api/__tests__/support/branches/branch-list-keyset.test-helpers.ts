import type { BranchRow } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
  type BranchListFacets,
  BranchListSortDirection,
} from "@repo/api/src/types/branch-list-contract";
import {
  type BranchStatusOrdering,
  DEFAULT_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import {
  type ListFacetCounts,
  type ListPageGroups,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListSortDirection,
  type ListSortRule,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { ArtifactType, withDb } from "@repo/database";
import {
  NOW,
  operationQueryFor,
} from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import {
  readOracleListValues,
  withOracleListValues,
} from "@/__tests__/support/stored-values/oracle-list-values";
import { BranchCandidateActivity } from "@/app/branches/branch-candidate-activity-sql";
import { getBranchCandidateSnapshots } from "@/app/branches/branch-candidate-read";
import { createBranchListEnrichmentDomain } from "@/app/branches/branch-list-enrichment";
import {
  type BranchListKeysetInput,
  readBranchListKeyset,
  readBranchListKeysetGroups,
  readBranchListKeysetIds,
} from "@/app/branches/branch-list-keyset-read";
import {
  type BranchKeysetQuery,
  branchKeysetQuerySchema,
} from "@/app/branches/branch-list-keyset-validators";
import { projectBranchListRows } from "@/app/branches/branch-list-projection";
import type { BranchListOperationQuery } from "@/app/branches/branch-list-query";
import { getBranchRowsById } from "@/app/branches/branch-read-service/persisted-row-read";
import { listServerPageBranches } from "@/app/branches/branch-read-service/server-page-list";

export type KeysetIdsPage = {
  ids: string[];
  total?: number;
  nextCursor?: string;
  hasMore: boolean;
  facets?: ListFacetCounts;
};

export type KeysetRead = {
  listQuery?: ListQueryExpression;
  search?: string;
  limit: number;
  cursor?: string;
  viewerId?: string;
  statusOrdering?: BranchStatusOrdering;
  group?: KeysetGroupParams;
};

export type KeysetGroupParams = {
  groupBy: string;
  groupKey?: string;
  secondaryGroupBy?: string;
  secondaryGroupKey?: string;
  includeAggregates?: false;
};

export type ServerArmFilters = Pick<
  BranchListOperationQuery,
  | "endDate"
  | "lastActiveRanges"
  | "locMax"
  | "locMin"
  | "names"
  | "owners"
  | "priorities"
  | "pullRequests"
  | "repositories"
  | "search"
  | "sortDir"
  | "sortKey"
  | "startDate"
  | "statuses"
  | "tags"
>;

const MAX_WALK_PAGES = 200;

export function keysetQuery(
  read: KeysetRead,
  view?: ListPageView
): BranchKeysetQuery {
  const { includeAggregates, ...group } = read.group ?? {};
  return branchKeysetQuerySchema.parse({
    pageMode: ListPageMode.Keyset,
    ...group,
    ...(includeAggregates === false ? { includeAggregates: "false" } : {}),
    ...(view === undefined ? {} : { view }),
    limit: String(read.limit),
    ...(read.listQuery === undefined
      ? {}
      : {
          [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(
            read.listQuery
          ),
        }),
    ...(read.search === undefined ? {} : { search: read.search }),
    ...(read.cursor === undefined ? {} : { cursor: read.cursor }),
  });
}

export function keysetInput(
  organizationId: string,
  read: Pick<KeysetRead, "viewerId">
): BranchListKeysetInput {
  return {
    organizationId,
    ...(read.viewerId === undefined ? {} : { viewerId: read.viewerId }),
  };
}

export async function readKeysetIds(
  organizationId: string,
  read: KeysetRead
): Promise<KeysetIdsPage> {
  const result = await readBranchListKeysetIds(
    keysetQuery(read),
    keysetInput(organizationId, read),
    read.statusOrdering ?? DEFAULT_BRANCH_STATUS_ORDERING
  );
  if (!result.ok) {
    throw new Error(`refused: ${result.refused.code}`);
  }
  return {
    ids: result.page.items,
    total: result.page.total,
    nextCursor: result.page.nextCursor,
    hasMore: result.page.hasMore,
    facets: result.page.facets,
  };
}

export async function readKeysetGroups(
  organizationId: string,
  read: Omit<KeysetRead, "cursor"> & { group: KeysetGroupParams }
): Promise<ListPageGroups> {
  const result = await readBranchListKeysetGroups(
    keysetQuery(read, ListPageView.Groups),
    keysetInput(organizationId, read),
    read.statusOrdering ?? DEFAULT_BRANCH_STATUS_ORDERING
  );
  if (!result.ok) {
    throw new Error(`refused: ${result.refused.code}`);
  }
  return result.body;
}

export async function walkKeysetIds(
  organizationId: string,
  read: Omit<KeysetRead, "cursor">
): Promise<KeysetIdsPage[]> {
  const pages: KeysetIdsPage[] = [];
  let cursor: string | undefined;
  do {
    const page = await readKeysetIds(organizationId, { ...read, cursor });
    pages.push(page);
    cursor = page.nextCursor;
  } while (cursor !== undefined && pages.length < MAX_WALK_PAGES);
  return pages;
}

export async function readKeysetPage(organizationId: string, read: KeysetRead) {
  const result = await readBranchListKeyset(
    keysetQuery(read),
    keysetInput(organizationId, read),
    read.statusOrdering ?? DEFAULT_BRANCH_STATUS_ORDERING
  );
  if (!result.ok) {
    throw new Error(`refused: ${result.refused.code}`);
  }
  return result.body;
}

export function branchExpression(
  filters: ListFilterClause[] = [],
  sorts: ListSortRule[] = []
): ListQueryExpression {
  return {
    version: LIST_QUERY_EXPRESSION_VERSION,
    ...(filters.length === 0 ? {} : { filters }),
    ...(sorts.length === 0 ? {} : { sorts }),
  };
}

export function expressionForServerQuery(
  query: Partial<ServerArmFilters>
): ListQueryExpression {
  const filters: ListFilterClause[] = [
    ...anyOf(BranchListField.Name, query.names),
    ...anyOf(BranchListField.Owner, query.owners),
    ...anyOf(BranchListField.Status, query.statuses),
    ...anyOf(BranchListField.PullRequest, query.pullRequests),
    ...anyOf(BranchListField.LastActivity, query.lastActiveRanges),
    ...anyOf(BranchListField.Repo, query.repositories),
    ...anyOf(BranchListField.Tags, query.tags),
    ...priorityClause(query.priorities),
  ];
  if (query.locMin !== undefined || query.locMax !== undefined) {
    filters.push({
      field: BranchListField.Changes,
      operator: ListFilterOperator.IsBetween,
      ...(query.locMin === undefined ? {} : { min: query.locMin }),
      ...(query.locMax === undefined ? {} : { max: query.locMax }),
    });
  }
  if (query.startDate || query.endDate) {
    filters.push({
      field: BranchListField.LastActivity,
      operator: ListFilterOperator.IsBetween,
      ...(query.startDate ? { min: query.startDate.toISOString() } : {}),
      ...(query.endDate ? { max: query.endDate.toISOString() } : {}),
      includeEmpty: true,
    });
  }
  return branchExpression(
    filters,
    query.sortKey
      ? [
          {
            field: query.sortKey,
            direction:
              query.sortDir === BranchListSortDirection.Asc
                ? ListSortDirection.Asc
                : ListSortDirection.Desc,
          },
        ]
      : []
  );
}

export async function readServerArm(
  organizationId: string,
  query: Partial<BranchListOperationQuery>
) {
  const response = await withDb((db) =>
    listServerPageBranches(
      db,
      organizationId,
      undefined,
      operationQueryFor({
        ...query,
        limit: BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
        offset: 0,
      }),
      NOW,
      createBranchListEnrichmentDomain(),
      DEFAULT_BRANCH_STATUS_ORDERING
    )
  );
  if (!response.facets) {
    throw new Error("A server page must always carry its facets");
  }
  return { ...response, facets: response.facets };
}

export async function branchIdsByName(
  organizationId: string
): Promise<Map<string, string>> {
  const rows = await withDb((db) =>
    db.artifact.findMany({
      where: { organizationId, type: ArtifactType.BRANCH },
      select: { id: true, name: true },
    })
  );
  return new Map(rows.map((row) => [row.name, row.id]));
}

export async function readKernelRows(
  organizationId: string,
  operationQuery: BranchListOperationQuery
): Promise<BranchRow[]> {
  return await withDb(async (db) => {
    const candidates = await getBranchCandidateSnapshots(
      db,
      organizationId,
      operationQuery,
      BranchCandidateActivity.Stored
    );
    const rows = withOracleListValues(
      await getBranchRowsById(
        db,
        organizationId,
        candidates.map((candidate) => candidate.id),
        NOW
      ),
      await readOracleListValues(organizationId)
    );
    const projected = await projectBranchListRows(
      db,
      organizationId,
      rows,
      operationQuery,
      undefined,
      { includeAttributedCost: false }
    );
    return projected.items;
  });
}

export type FacetCountsByField = Record<string, Record<string, number>>;

export function kernelFacetCounts(
  facets: BranchListFacets
): FacetCountsByField {
  const counts = (facet: keyof BranchListFacets) =>
    Object.fromEntries(
      facets[facet].options
        .filter((option) => option.count > 0)
        .map((option) => [option.id, option.count])
    );
  return {
    [BranchListField.Name]: counts("names"),
    [BranchListField.Owner]: counts("owners"),
    [BranchListField.Status]: counts("statuses"),
    [BranchListField.PullRequest]: counts("pullRequests"),
    [BranchListField.LastActivity]: counts("lastActiveRanges"),
    [BranchListField.Repo]: counts("repositories"),
    [BranchListField.Tags]: counts("tags"),
  };
}

export function keysetFacetCounts(
  facets: ListFacetCounts | undefined,
  fields: readonly string[]
): FacetCountsByField {
  return Object.fromEntries(
    fields.map((field) => [
      field,
      Object.fromEntries(
        (facets?.[field]?.options ?? []).flatMap((option) =>
          option.value === null ? [] : [[option.value, option.count]]
        )
      ),
    ])
  );
}

function anyOf(
  field: BranchListField,
  values: readonly string[] | undefined
): ListFilterClause[] {
  return values && values.length > 0
    ? [{ field, operator: ListFilterOperator.IsAnyOf, values: [...values] }]
    : [];
}

function priorityClause(
  priorities: readonly string[] | undefined
): ListFilterClause[] {
  if (!priorities || priorities.length === 0) {
    return [];
  }
  const members = priorities.filter((value) => value !== PRIORITY_UNSET_VALUE);
  const includesUnset = members.length !== priorities.length;
  if (members.length === 0) {
    return [
      { field: BranchListField.Priority, operator: ListFilterOperator.IsEmpty },
    ];
  }
  return [
    {
      field: BranchListField.Priority,
      operator: ListFilterOperator.IsAnyOf,
      values: members,
      ...(includesUnset ? { includeEmpty: true } : {}),
    },
  ];
}
