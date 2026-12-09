import {
  BranchListFacetAvailability,
  type BranchListFacetOption,
  type BranchListFacetResult,
  type BranchListFacets,
  type BranchServerPageQuery,
  retiredBranchListCollaboratorsFacet,
} from "@repo/api/src/types/branch-list-contract";
import type { BranchStatusOrdering } from "@repo/api/src/types/branch-status-order";
import type { Prisma } from "@repo/database";
import {
  BRANCH_LIST_LAST_ACTIVE_OPTIONS,
  BRANCH_LIST_PULL_REQUEST_OPTIONS,
  branchListFacetAvailabilityFromCounts,
  branchListRepositoryDisplayLabels,
  branchListStatusLabel,
  compareFacetOptions,
} from "@repo/lib/branches/branch-list-page";
import {
  RequestPhase,
  timeRequestPhase,
} from "@/lib/observability/request-span-attribution";
import type { BranchListOperationQuery } from "../branch-list-query";
import {
  BranchListSqlAvailabilityMeasure,
  type BranchListSqlRow,
  BranchListSqlRowKind,
  branchServerPageSql,
} from "./branch-server-page-sql";

type BranchServerPageSqlClient = {
  $queryRaw: <T>(query: Prisma.Sql) => Promise<T>;
};

export type BranchServerPageSqlSnapshot = {
  pageIds: string[];
  total: number;
  repairedOffset: number;
  retainedUnavailableCount: number;
  facets: BranchListFacets;
};

export async function readBranchServerPageFromSql(
  db: BranchServerPageSqlClient,
  organizationId: string,
  operationQuery: BranchListOperationQuery,
  query: BranchServerPageQuery,
  evaluationNow: Date,
  ordering: BranchStatusOrdering
): Promise<BranchServerPageSqlSnapshot> {
  const statement = branchServerPageSql(
    organizationId,
    operationQuery,
    query,
    evaluationNow,
    ordering
  );
  const rows = await timeRequestPhase(RequestPhase.Sql, () =>
    db.$queryRaw<BranchListSqlRow[]>(statement)
  );
  return decodeBranchServerPageRows(rows, ordering);
}

export function decodeBranchServerPageRows(
  rows: readonly BranchListSqlRow[],
  ordering: BranchStatusOrdering
): BranchServerPageSqlSnapshot {
  const pageRows = rows
    .filter(
      (row) => row.kind === BranchListSqlRowKind.Page && row.value !== null
    )
    .sort(compareBranchPageRows);
  const pageIds = pageRows.flatMap((row) =>
    row.value === null ? [] : [row.value]
  );
  const facetRows = rows.filter(
    (row) => row.kind === BranchListSqlRowKind.Facet
  );
  const availability = availabilityTallies(rows);
  const repositoryLabels = branchListRepositoryDisplayLabels(
    facetOptions(facetRows, "repositories").map((option) => option.id)
  );
  return {
    pageIds,
    total: scalar(rows, BranchListSqlRowKind.Total),
    repairedOffset: scalar(rows, BranchListSqlRowKind.Offset),
    retainedUnavailableCount: scalar(rows, BranchListSqlRowKind.Retained),
    facets: {
      names: dynamicFacet(
        facetOptions(facetRows, "names"),
        BranchListFacetAvailability.Complete
      ),
      owners: dynamicFacet(
        facetOptions(facetRows, "owners"),
        availability("owners")
      ),
      collaborators: retiredBranchListCollaboratorsFacet(),
      statuses: fixedFacet(
        facetRows,
        "statuses",
        ordering.order.map((status) => [status, branchListStatusLabel(status)])
      ),
      pullRequests: fixedFacet(
        facetRows,
        "pullRequests",
        BRANCH_LIST_PULL_REQUEST_OPTIONS
      ),
      lastActiveRanges: fixedFacet(
        facetRows,
        "lastActiveRanges",
        BRANCH_LIST_LAST_ACTIVE_OPTIONS
      ),
      repositories: dynamicFacet(
        facetOptions(facetRows, "repositories").map((option) => ({
          ...option,
          label: repositoryLabels.get(option.id) ?? option.label,
        })),
        BranchListFacetAvailability.Complete
      ),
      tags: dynamicFacet(
        facetOptions(facetRows, "tags"),
        BranchListFacetAvailability.Complete
      ),
    },
  };
}

function scalar(
  rows: readonly BranchListSqlRow[],
  kind: BranchListSqlRowKind
): number {
  return Number(rows.find((row) => row.kind === kind)?.count ?? 0);
}

function facetOptions(
  facetRows: readonly BranchListSqlRow[],
  facet: string
): BranchListFacetOption[] {
  return facetRows
    .filter((row) => row.facet === facet && row.value !== null)
    .map((row) => ({
      id: row.value ?? "",
      label: row.label ?? row.value ?? "",
      count: Number(row.count ?? 0),
    }));
}

function dynamicFacet(
  options: readonly BranchListFacetOption[],
  facetAvailability: BranchListFacetAvailability
): BranchListFacetResult {
  return {
    availability: facetAvailability,
    options: [...options].sort(compareFacetOptions),
  };
}

function fixedFacet(
  facetRows: readonly BranchListSqlRow[],
  facet: string,
  options: readonly (readonly [string, string])[]
): BranchListFacetResult {
  const counts = new Map(
    facetOptions(facetRows, facet).map((option) => [option.id, option.count])
  );
  return {
    availability: BranchListFacetAvailability.Complete,
    options: options.map(([id, label]) => ({
      id,
      label,
      count: counts.get(id) ?? 0,
    })),
  };
}

function availabilityTallies(
  rows: readonly BranchListSqlRow[]
): (facet: string) => BranchListFacetAvailability {
  const measures = new Map<string, number>();
  for (const row of rows) {
    if (row.kind === BranchListSqlRowKind.Availability && row.facet) {
      measures.set(`${row.facet}:${row.value}`, Number(row.count ?? 0));
    }
  }
  const measure = (facet: string, name: BranchListSqlAvailabilityMeasure) =>
    measures.get(`${facet}:${name}`) ?? 0;
  return (facet: string) =>
    branchListFacetAvailabilityFromCounts(
      measure(facet, BranchListSqlAvailabilityMeasure.Rows),
      measure(facet, BranchListSqlAvailabilityMeasure.NonComplete),
      measure(facet, BranchListSqlAvailabilityMeasure.Unavailable)
    );
}

function compareBranchPageRows(
  left: BranchListSqlRow,
  right: BranchListSqlRow
): number {
  const leftOrder = Number(left.ord ?? 0);
  const rightOrder = Number(right.ord ?? 0);
  const leftRank = Number.isFinite(leftOrder)
    ? leftOrder
    : Number.POSITIVE_INFINITY;
  const rightRank = Number.isFinite(rightOrder)
    ? rightOrder
    : Number.POSITIVE_INFINITY;
  if (leftRank !== rightRank) {
    return leftRank < rightRank ? -1 : 1;
  }
  return String(left.value).localeCompare(String(right.value));
}
