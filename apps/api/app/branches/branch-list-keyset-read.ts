import type { BranchTagPermissions } from "@repo/api/src/types/branch";
import { BranchViewerScope } from "@repo/api/src/types/branch";
import {
  type BranchLastActiveCohort,
  BranchListCohortScope,
  branchListCohortKey,
} from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  type BranchKeysetListPage,
  BranchListFacetAvailability,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import type { BranchStatusOrdering } from "@repo/api/src/types/branch-status-order";
import type {
  ListFacetCounts,
  ListPage,
  ListPageGroups,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { listQueryWindowBoundMs } from "@repo/api/src/types/list-query-ordering-semantics";
import { withDb } from "@repo/database";
import {
  listGroupIdentity,
  listGroupRequest,
} from "@/lib/list-compiler/list-group-request";
import { listQueryIdentity } from "@/lib/list-compiler/list-keyset-cursor";
import {
  type ListReadRefused,
  type RunListPageResult,
  type RunListReadInput,
  runListGroups,
  runListPage,
} from "@/lib/list-compiler/run-list-page";
import {
  RequestPhase,
  timeRequestPhase,
} from "@/lib/observability/request-span-attribution";
import {
  buildBranchLastActiveCohort,
  reportUnkeyedBranchLastActiveCohort,
} from "./branch-last-active-cohort";
import {
  BranchLastActiveScanScope,
  reportImpossibleBranchLastActiveInstants,
} from "./branch-last-active-instant-report";
import { withBranchListCustomFieldValues } from "./branch-list-custom-field-values";
import {
  BRANCH_LIST_ID,
  type BranchListDateWindow,
  type BranchListScope,
  branchListDefinition,
  splitBranchListDateWindows,
} from "./branch-list-definition";
import {
  type BranchListEnrichmentDomain,
  retryWithoutFailedBranchListEnrichment,
} from "./branch-list-enrichment";
import type { BranchKeysetQuery } from "./branch-list-keyset-validators";
import {
  attachBranchListPageCostMetadata,
  projectBranchListRows,
  sliceBranchListMetadata,
} from "./branch-list-projection";
import { branchListQuerySchema } from "./branch-list-query";
import { getBranchRowsById } from "./branch-read-service/persisted-row-read";

export type BranchListKeysetInput = {
  organizationId: string;
  viewerId?: string;
  tagPermissions?: BranchTagPermissions;
};

export type BranchListKeysetResult =
  | { ok: true; body: BranchKeysetListPage }
  | { ok: false; refused: ListReadRefused };

export type BranchListKeysetIdsResult = RunListPageResult<string>;

export type BranchListKeysetGroupsResult =
  | { ok: true; body: ListPageGroups }
  | { ok: false; refused: ListReadRefused };

export async function readBranchListKeyset(
  query: BranchKeysetQuery,
  input: BranchListKeysetInput,
  statusOrdering: BranchStatusOrdering
): Promise<BranchListKeysetResult> {
  const expression = branchKeysetExpression(query);
  const split = splitBranchListDateWindows(expression);
  if (!split.ok) {
    return split;
  }
  const read = await retryWithoutFailedBranchListEnrichment(
    input.organizationId,
    (enrichment) =>
      readHydratedBranchKeysetPage(
        { query, input, statusOrdering, split },
        enrichment
      )
  );
  if (!read.ok) {
    return read;
  }
  const lastActiveCohort =
    query.groupKey === undefined
      ? branchKeysetLastActiveCohort(
          input.organizationId,
          read.page,
          { expression, search: query.search },
          new Date(read.page.pageInfo.now)
        )
      : undefined;
  const body = await withBranchListCustomFieldValues(input.organizationId, {
    ...read.page,
    ...read.extras,
    viewerScope: BranchViewerScope.Organization,
    ...(lastActiveCohort ? { lastActiveCohort } : {}),
  });
  return { ok: true, body };
}

export async function readBranchListKeysetIds(
  query: BranchKeysetQuery,
  input: BranchListKeysetInput,
  statusOrdering: BranchStatusOrdering
): Promise<BranchListKeysetIdsResult> {
  const split = splitBranchListDateWindows(branchKeysetExpression(query));
  if (!split.ok) {
    return split;
  }
  return await runBranchKeysetPage(
    { query, input, statusOrdering, split },
    (ids) => Promise.resolve(ids)
  );
}

export async function readBranchListKeysetGroups(
  query: BranchKeysetQuery,
  input: BranchListKeysetInput,
  statusOrdering: BranchStatusOrdering
): Promise<BranchListKeysetGroupsResult> {
  const split = splitBranchListDateWindows(branchKeysetExpression(query));
  if (!split.ok) {
    return split;
  }
  const read = await runListGroups(
    branchKeysetReadInput({ query, input, statusOrdering, split })
  );
  return read.ok ? { ok: true, body: read.groups } : read;
}

function branchKeysetRetainedUnavailable(
  facets: ListFacetCounts | undefined,
  expression: ListQueryExpression
): number | undefined {
  const facet = facets?.[BranchListField.LastActivity];
  if (facet?.availability !== BranchListFacetAvailability.Complete) {
    return;
  }
  const narrowsToKnownRanges = (expression.filters ?? []).some(
    (clause) =>
      clause.field === BranchListField.LastActivity &&
      clause.operator === ListFilterOperator.IsAnyOf
  );
  if (narrowsToKnownRanges) {
    return 0;
  }
  return facet.options.find((option) => option.value === null)?.count ?? 0;
}

function branchKeysetCohortKey(
  request: { expression: ListQueryExpression; search: string | undefined },
  cohort: { organizationId: string; total: number }
): string | undefined {
  const { version, filters } = request.expression;
  const unsorted: ListQueryExpression = {
    version,
    ...(filters === undefined ? {} : { filters }),
  };
  const parsed = branchListQuerySchema.safeParse({
    pageMode: BranchListPageMode.Server,
    limit: String(BRANCH_LIST_SERVER_PAGE_SIZE),
    [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(unsorted),
    ...(request.search === undefined ? {} : { search: request.search }),
  });
  if (parsed.success) {
    return branchListCohortKey(parsed.data);
  }
  reportUnkeyedBranchLastActiveCohort(
    {
      scope: BranchListCohortScope.RequestFilters,
      total: cohort.total,
      issues: parsed.error.issues,
    },
    { organizationId: cohort.organizationId }
  );
  return;
}

function branchKeysetLastActiveCohort(
  organizationId: string,
  page: Pick<BranchKeysetListPage, "facets" | "total">,
  request: { expression: ListQueryExpression; search: string | undefined },
  evaluationNow: Date
): BranchLastActiveCohort | undefined {
  if (page.total === undefined) {
    return;
  }
  const retainedUnavailable = branchKeysetRetainedUnavailable(
    page.facets,
    request.expression
  );
  if (retainedUnavailable === undefined) {
    return;
  }
  const cohortKey = branchKeysetCohortKey(request, {
    organizationId,
    total: page.total,
  });
  if (cohortKey === undefined) {
    return;
  }
  return buildBranchLastActiveCohort(
    {
      scope: BranchListCohortScope.RequestFilters,
      cohortKey,
      evaluationNow,
      total: page.total,
      retainedUnavailable,
    },
    { organizationId }
  );
}

async function hydrateBranchKeysetPage(
  input: BranchListKeysetInput,
  pageIds: string[],
  evaluationNow: Date,
  windows: readonly BranchListDateWindow[],
  enrichment: BranchListEnrichmentDomain
): Promise<BranchKeysetHydration> {
  const { organizationId } = input;
  const usageWindow = { evaluationNow, ...usageWindowOf(windows) };
  return await withDb((db) =>
    timeRequestPhase(RequestPhase.Hydration, async () => {
      const rows = await getBranchRowsById(
        db,
        organizationId,
        pageIds,
        evaluationNow
      );
      const projected = await projectBranchListRows(
        db,
        organizationId,
        rows,
        usageWindow,
        input.tagPermissions,
        { includeAttributedCost: false, enrichment }
      );
      const pageCostMetadata = await attachBranchListPageCostMetadata(
        db,
        organizationId,
        projected,
        projected.items,
        enrichment
      );
      reportImpossibleBranchLastActiveInstants({
        rows: pageCostMetadata.items,
        nowIso: evaluationNow.toISOString(),
        organizationId,
        scanScope: BranchLastActiveScanScope.Page,
      });
      return {
        items: pageCostMetadata.items,
        ...sliceBranchListMetadata(projected, pageCostMetadata.items),
        ...(pageCostMetadata.sessionBranchCount
          ? { sessionBranchCount: pageCostMetadata.sessionBranchCount }
          : {}),
      };
    })
  );
}

function usageWindowOf(windows: readonly BranchListDateWindow[]): {
  startDate?: Date;
  endDate?: Date;
} {
  const starts = windows.flatMap((window) =>
    window.startDate === undefined
      ? []
      : [listQueryWindowBoundMs(window.startDate)]
  );
  const ends = windows.flatMap((window) =>
    window.endDate === undefined ? [] : [listQueryWindowBoundMs(window.endDate)]
  );
  return {
    ...(starts.length === 0
      ? {}
      : { startDate: new Date(Math.max(...starts)) }),
    ...(ends.length === 0 ? {} : { endDate: new Date(Math.min(...ends)) }),
  };
}

function branchKeysetExpression(query: BranchKeysetQuery): ListQueryExpression {
  return query.listQuery ?? { version: LIST_QUERY_EXPRESSION_VERSION };
}

type BranchKeysetHydration = Pick<
  BranchKeysetListPage,
  "items" | "lifetimeSessionCostUsd" | "sessionBranchCount" | "sessionCostUsd"
>;

type BranchKeysetRead = {
  query: BranchKeysetQuery;
  input: BranchListKeysetInput;
  statusOrdering: BranchStatusOrdering;
  split: {
    expression: ListQueryExpression;
    windows: readonly BranchListDateWindow[];
  };
};

async function runBranchKeysetPage<Row>(
  read: BranchKeysetRead,
  hydrate: (ids: string[], now: Date) => Promise<Row[]>
): Promise<RunListPageResult<Row>> {
  let definitionNow: Date | undefined;
  return await runListPage<Row>({
    ...branchKeysetReadInput(read, (now) => {
      definitionNow = now;
    }),
    cursor: read.query.cursor,
    includeAggregates: read.query.includeAggregates,
    hydrate: (ids) => {
      if (definitionNow === undefined) {
        throw new Error(
          "runListPage hydrated a Branch page before building its definition"
        );
      }
      return hydrate(ids, definitionNow);
    },
  });
}

async function readHydratedBranchKeysetPage(
  read: BranchKeysetRead,
  enrichment: BranchListEnrichmentDomain
): Promise<
  | {
      ok: true;
      page: ListPage<BranchKeysetListPage["items"][number]>;
      extras: Omit<BranchKeysetHydration, "items">;
    }
  | { ok: false; refused: ListReadRefused }
> {
  let extras: Omit<BranchKeysetHydration, "items"> = {};
  const result = await runBranchKeysetPage(read, async (ids, now) => {
    const { items, ...rest } = await hydrateBranchKeysetPage(
      read.input,
      ids,
      now,
      read.split.windows,
      enrichment
    );
    extras = rest;
    return items;
  });
  return result.ok ? { ok: true, page: result.page, extras } : result;
}

function branchKeysetReadInput(
  read: BranchKeysetRead,
  onDefinitionNow?: (now: Date) => void
): RunListReadInput {
  const { query, input, statusOrdering, split } = read;
  const scope: BranchListScope = {
    organizationId: input.organizationId,
    statusOrdering,
    windows: split.windows,
  };
  return {
    identity: listQueryIdentity({
      listId: BRANCH_LIST_ID,
      scope: {
        organizationId: input.organizationId,
        viewerId: input.viewerId ?? null,
        statusOrdering: statusOrdering.name,
      },
      expression: branchKeysetExpression(query),
      search: query.search,
      ...listGroupIdentity(query),
    }),
    request: {
      expression: split.expression,
      search: query.search,
      limit: query.limit,
      ...listGroupRequest(query),
    },
    buildDefinition: (now) => {
      onDefinitionNow?.(now);
      return Promise.resolve({
        ok: true,
        definition: branchListDefinition(scope, now),
      });
    },
  };
}
